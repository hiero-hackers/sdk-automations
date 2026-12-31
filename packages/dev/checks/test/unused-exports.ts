/**
 * Which names a set of source files declares and never uses: exported
 * declarations, and the callable members of classes, interfaces and type
 * literals. The compiler resolves every name, so two things spelled alike are
 * not confused. A member read off a type its container fits counts as used.
 */

import * as ast from "typescript/ast";
import { createFileSystem } from "typescript/fs";
import * as ts from "typescript/sync";

/** The path a file is reported under, or `undefined` for a file that is not measured. */
export type Measured = (fileName: string) => string | undefined;

/** The compiler's answers, and the measured files by the key a declaration names its file with. */
interface Scan {
    readonly checker: ts.Checker;
    readonly sources: ReadonlyMap<string, ast.SourceFile>;
}

// ─── What is measured ────────────────────────────────────────────────

const targetOf = (scan: Scan, symbol: ts.Symbol): ts.Symbol =>
    (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : scan.checker.getAliasedSymbol(symbol);

const nameOf = (declaration: ast.Declaration): string | undefined =>
    ast.getNameOfDeclaration(declaration)?.getText();

/** Where a symbol is declared in the measured files; a declaration anywhere else is never fetched. */
const declarationsOf = (scan: Scan, symbol: ts.Symbol): ast.Declaration[] =>
    symbol.declarations
        .filter((handle) => scan.sources.has(handle.path))
        .flatMap((handle) => handle.resolve() ?? []);

/** Every declaration a file exports, a barrel's re-exports resolved to where they are written. */
function exportedBy(scan: Scan, source: ast.SourceFile): ast.Declaration[] {
    const module = scan.checker.getSymbolAtLocation(source);
    if (module === undefined) return [];
    return scan.checker
        .getExportsOfModule(module)
        .flatMap((exported) => declarationsOf(scan, targetOf(scan, exported)))
        .filter((declaration) => !ast.isSourceFile(declaration));
}

/** The class, interface or type alias whose members a node lists, by name. */
function containerOf(node: ast.Node): string | undefined {
    if (ast.isClassLikeDeclaration(node) || ast.isInterfaceDeclaration(node))
        return node.name?.text;
    const alias = ast.findAncestor(node, ast.isTypeAliasDeclaration);
    return ast.isTypeLiteralNode(node) ? alias?.name.text : undefined;
}

function isCallable(scan: Scan, member: ast.Node): boolean {
    if (ast.isMethodDeclaration(member) || ast.isMethodSignatureDeclaration(member)) return true;
    if (!ast.isPropertySignatureDeclaration(member) && !ast.isPropertyDeclaration(member))
        return false;
    const type = scan.checker.getNonNullableType(scan.checker.getTypeAtLocation(member));
    return type.getCallSignatures().length > 0;
}

/** Every callable member a file declares, each with the name a reader would call it by. */
function membersIn(scan: Scan, source: ast.SourceFile): Map<ast.Declaration, string> {
    const found = new Map<ast.Declaration, string>();
    const visit = (node: ast.Node): void => {
        const container = containerOf(node);
        if (container !== undefined) {
            const { members } = node as ast.ClassLikeDeclaration | ast.InterfaceDeclaration;
            for (const member of members) {
                const name = nameOf(member);
                if (name !== undefined && isCallable(scan, member))
                    found.set(member, `${container}.${name}`);
            }
        }
        node.forEachChild(visit);
    };
    visit(source);
    return found;
}

// ─── What is used ────────────────────────────────────────────────────

const within = (inner: ast.Node, outer: ast.Node): boolean =>
    inner.getSourceFile() === outer.getSourceFile() &&
    inner.getStart() >= outer.getStart() &&
    inner.end <= outer.end;

/** The symbol a node uses rather than declares; a name being declared or re-exported uses none. */
function usedAt(scan: Scan, node: ast.Node): ts.Symbol | undefined {
    if (ast.isShorthandPropertyAssignment(node))
        return scan.checker.getShorthandAssignmentValueSymbol(node);
    if (ast.isBindingElement(node) && ast.isObjectBindingPattern(node.parent)) {
        const property = node.propertyName ?? node.name;
        return property !== undefined && ast.isIdentifier(property)
            ? scan.checker.getTypeAtLocation(node.parent).getProperty(property.text)
            : undefined;
    }
    const named = ast.isIdentifier(node) || ast.isPrivateIdentifier(node);
    const indexed = ast.isStringLiteralLikeNode(node) && ast.isElementAccessExpression(node.parent);
    if ((!named && !indexed) || ast.isExportSpecifier(node.parent)) return undefined;
    const symbol = scan.checker.getSymbolAtLocation(node);
    if (symbol === undefined) return undefined;
    const declares = declarationsOf(scan, symbol).some(
        (made) => ast.getNameOfDeclaration(made) === node,
    );
    return declares ? undefined : symbol;
}

/** The member name a node reads, and the node it reads it off. */
function readAt(node: ast.Node): readonly [name: string, from: ast.Node] | undefined {
    if (ast.isPropertyAccessExpression(node)) return [node.name.text, node.expression];
    if (ast.isElementAccessExpression(node) && ast.isStringLiteralLikeNode(node.argumentExpression))
        return [node.argumentExpression.text, node.expression];
    if (ast.isBindingElement(node) && ast.isObjectBindingPattern(node.parent)) {
        const property = node.propertyName ?? node.name;
        return property !== undefined && ast.isIdentifier(property)
            ? [property.text, node.parent]
            : undefined;
    }
    return undefined;
}

/** Every member of a value spread into a literal or asserted to another type: it leaves the scan's sight. */
function carriedAt(scan: Scan, node: ast.Node): ts.Symbol[] {
    if (!ast.isSpreadAssignment(node) && !ast.isAsExpression(node)) return [];
    const carried = scan.checker.getTypeAtLocation(node.expression);
    return (ts.isUnionType(carried) ? carried.getTypes() : [carried]).flatMap((type) =>
        type.getProperties(),
    );
}

/** What the measured files use: declarations by name, and the types each member name was read off. */
interface Uses {
    readonly declarations: Set<ast.Declaration>;
    readonly receivers: Map<string, Map<number, ts.Type>>;
}

/** Every use in the measured files; a use inside the declaration it names is left out. */
function usesIn(scan: Scan): Uses {
    const uses: Uses = { declarations: new Set(), receivers: new Map() };
    const visit = (node: ast.Node): void => {
        const symbol = usedAt(scan, node);
        const symbols = symbol === undefined ? [] : [targetOf(scan, symbol)];
        for (const used of [...symbols, ...carriedAt(scan, node)]) {
            for (const declaration of declarationsOf(scan, used)) {
                if (!within(node, declaration)) uses.declarations.add(declaration);
            }
        }
        const read = readAt(node);
        if (read !== undefined) {
            const receiver = scan.checker.getApparentType(
                scan.checker.getNonNullableType(scan.checker.getTypeAtLocation(read[1])),
            );
            const known = uses.receivers.get(read[0]) ?? new Map<number, ts.Type>();
            uses.receivers.set(read[0], known.set(receiver.id, receiver));
        }
        node.forEachChild(visit);
    };
    scan.sources.forEach(visit);
    return uses;
}

/** Is this member read off a type its container fits, or one that fits its container? */
function readThroughAnother(scan: Scan, member: ast.Declaration, uses: Uses): boolean {
    const container = scan.checker.getTypeAtLocation(member.parent);
    const receivers = uses.receivers.get(nameOf(member) ?? "")?.values() ?? [];
    return [...receivers].some(
        (receiver) =>
            scan.checker.isTypeAssignableTo(container, receiver) ||
            scan.checker.isTypeAssignableTo(receiver, container),
    );
}

// ─── The scan ────────────────────────────────────────────────────────

/** Every measured name no measured file uses, as `path: Name` or `path: Container.member`, sorted. */
export function unusedIn(project: ts.Project, measured: Measured): string[] {
    const sources = new Map<string, ast.SourceFile>();
    for (const fileName of project.program.getSourceFileNames()) {
        const source =
            measured(fileName) === undefined ? undefined : project.program.getSourceFile(fileName);
        if (source !== undefined) sources.set(source.path, source);
    }
    const scan: Scan = { checker: project.checker, sources };
    const exported = new Map<ast.Declaration, string>();
    const members = new Map<ast.Declaration, string>();
    for (const source of sources.values()) {
        for (const declaration of exportedBy(scan, source)) {
            const name = nameOf(declaration);
            if (name !== undefined) exported.set(declaration, name);
        }
        for (const [member, name] of membersIn(scan, source)) members.set(member, name);
    }
    const uses = usesIn(scan);
    const unused = [
        ...[...exported].filter(([declaration]) => !uses.declarations.has(declaration)),
        ...[...members].filter(
            ([member]) => !uses.declarations.has(member) && !readThroughAnother(scan, member, uses),
        ),
    ]
        .map(([declaration, name]) => [measured(declaration.getSourceFile().fileName), name])
        .filter(([path]) => path !== undefined)
        .map(([path, name]) => `${path}: ${name}`);
    return [...new Set(unused)].sort();
}

/** The one project a compiler session builds over the named roots. */
export function projectOf(
    api: ts.API,
    rootFiles: readonly string[],
    compilerOptions: ts.CompilerOptions,
    sources?: Readonly<Record<string, string>>,
): ts.Project {
    const fileSystem =
        sources === undefined ? undefined : createFileSystem(Object.entries(sources));
    const snapshot = api.createSnapshot({
        ...(fileSystem === undefined ? {} : { fileSystem }),
        createPrograms: [{ rootFiles, compilerOptions }],
    });
    const [project] = snapshot.getProjects();
    if (project === undefined) throw new Error("the compiler built no project");
    return project;
}

/** A project over sources held in memory: no library, and imports between the named files only. */
export function projectOver(api: ts.API, sources: Readonly<Record<string, string>>): ts.Project {
    const options: ts.CompilerOptions = {
        noLib: true,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
    };
    return projectOf(api, Object.keys(sources), options, sources);
}
