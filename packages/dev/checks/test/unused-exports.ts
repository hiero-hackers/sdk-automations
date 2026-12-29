/**
 * Which names a set of source files declares and never uses: exported
 * declarations, and the callable members of classes, interfaces and type
 * literals. The compiler resolves every name, so two things spelled alike are
 * not confused. A member read off a type its container fits counts as used.
 */

import ts from "typescript";

/** The path a file is reported under, or `undefined` for a file that is not measured. */
export type Measured = (fileName: string) => string | undefined;

// ─── What is measured ────────────────────────────────────────────────

const targetOf = (checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol =>
    (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol);

const nameOf = (declaration: ts.Declaration): string | undefined =>
    ts.getNameOfDeclaration(declaration)?.getText();

/** Every declaration a file exports, a barrel's re-exports resolved to where they are written. */
function exportedBy(checker: ts.TypeChecker, source: ts.SourceFile): ts.Declaration[] {
    const module = checker.getSymbolAtLocation(source);
    if (module === undefined) return [];
    return checker
        .getExportsOfModule(module)
        .flatMap((exported) => targetOf(checker, exported).declarations ?? [])
        .filter((declaration) => !ts.isSourceFile(declaration));
}

/** The class, interface or type alias whose members a node lists, by name. */
function containerOf(node: ts.Node): string | undefined {
    if (ts.isClassLike(node) || ts.isInterfaceDeclaration(node)) return node.name?.text;
    const alias = ts.findAncestor(node, ts.isTypeAliasDeclaration);
    return ts.isTypeLiteralNode(node) ? alias?.name.text : undefined;
}

function isCallable(checker: ts.TypeChecker, member: ts.Node): boolean {
    if (ts.isMethodDeclaration(member) || ts.isMethodSignature(member)) return true;
    if (!ts.isPropertySignature(member) && !ts.isPropertyDeclaration(member)) return false;
    const type = checker.getNonNullableType(checker.getTypeAtLocation(member));
    return type.getCallSignatures().length > 0;
}

/** Every callable member a file declares, each with the name a reader would call it by. */
function membersIn(checker: ts.TypeChecker, source: ts.SourceFile): Map<ts.Declaration, string> {
    const found = new Map<ts.Declaration, string>();
    const visit = (node: ts.Node): void => {
        const container = containerOf(node);
        if (container !== undefined) {
            const members = (node as ts.ClassLikeDeclaration | ts.InterfaceDeclaration).members;
            for (const member of members) {
                const name = nameOf(member);
                if (name !== undefined && isCallable(checker, member))
                    found.set(member, `${container}.${name}`);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
}

// ─── What is used ────────────────────────────────────────────────────

const within = (inner: ts.Node, outer: ts.Node): boolean =>
    inner.getSourceFile() === outer.getSourceFile() &&
    inner.getStart() >= outer.getStart() &&
    inner.end <= outer.end;

/** The symbol a node uses rather than declares; a name being declared or re-exported uses none. */
function usedAt(checker: ts.TypeChecker, node: ts.Node): ts.Symbol | undefined {
    if (ts.isShorthandPropertyAssignment(node))
        return checker.getShorthandAssignmentValueSymbol(node);
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
        const property = node.propertyName ?? node.name;
        return ts.isIdentifier(property)
            ? checker.getTypeAtLocation(node.parent).getProperty(property.text)
            : undefined;
    }
    const named = ts.isIdentifier(node) || ts.isPrivateIdentifier(node);
    const indexed = ts.isStringLiteralLike(node) && ts.isElementAccessExpression(node.parent);
    if ((!named && !indexed) || ts.isExportSpecifier(node.parent)) return undefined;
    const symbol = checker.getSymbolAtLocation(node);
    const declares = symbol?.declarations?.some((made) => ts.getNameOfDeclaration(made) === node);
    return declares === true ? undefined : symbol;
}

/** The member name a node reads, and the node it reads it off. */
function readAt(node: ts.Node): readonly [name: string, from: ts.Node] | undefined {
    if (ts.isPropertyAccessExpression(node)) return [node.name.text, node.expression];
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
        return [node.argumentExpression.text, node.expression];
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
        const property = node.propertyName ?? node.name;
        return ts.isIdentifier(property) ? [property.text, node.parent] : undefined;
    }
    return undefined;
}

/** Every member of a value spread into a literal or asserted to another type: it leaves the scan's sight. */
function carriedAt(checker: ts.TypeChecker, node: ts.Node): ts.Symbol[] {
    if (!ts.isSpreadAssignment(node) && !ts.isAsExpression(node)) return [];
    const carried = checker.getTypeAtLocation(node.expression);
    return (carried.isUnion() ? carried.types : [carried]).flatMap((type) => type.getProperties());
}

/** What the measured files use: declarations by name, and the types each member name was read off. */
interface Uses {
    readonly declarations: Set<ts.Declaration>;
    readonly receivers: Map<string, Set<ts.Type>>;
}

/** Every use in the measured files; a use inside the declaration it names is left out. */
function usesIn(checker: ts.TypeChecker, sources: readonly ts.SourceFile[]): Uses {
    const uses: Uses = { declarations: new Set(), receivers: new Map() };
    const visit = (node: ts.Node): void => {
        const symbol = usedAt(checker, node);
        const symbols = symbol === undefined ? [] : [targetOf(checker, symbol)];
        for (const used of [...symbols, ...carriedAt(checker, node)]) {
            for (const declaration of used.declarations ?? []) {
                if (!within(node, declaration)) uses.declarations.add(declaration);
            }
        }
        const read = readAt(node);
        if (read !== undefined) {
            const receiver = checker.getApparentType(
                checker.getNonNullableType(checker.getTypeAtLocation(read[1])),
            );
            uses.receivers.set(read[0], (uses.receivers.get(read[0]) ?? new Set()).add(receiver));
        }
        ts.forEachChild(node, visit);
    };
    sources.forEach(visit);
    return uses;
}

/** Is this member read off a type its container fits, or one that fits its container? */
function readThroughAnother(checker: ts.TypeChecker, member: ts.Declaration, uses: Uses): boolean {
    const container = checker.getTypeAtLocation(member.parent);
    const receivers = uses.receivers.get(nameOf(member) ?? "") ?? [];
    return [...receivers].some(
        (receiver) =>
            checker.isTypeAssignableTo(container, receiver) ||
            checker.isTypeAssignableTo(receiver, container),
    );
}

// ─── The scan ────────────────────────────────────────────────────────

/** Every measured name no measured file uses, as `path: Name` or `path: Container.member`, sorted. */
export function unusedIn(program: ts.Program, measured: Measured): string[] {
    const checker = program.getTypeChecker();
    const sources = program
        .getSourceFiles()
        .filter((source) => measured(source.fileName) !== undefined);
    const exported = new Map<ts.Declaration, string>();
    const members = new Map<ts.Declaration, string>();
    for (const source of sources) {
        for (const declaration of exportedBy(checker, source)) {
            const name = nameOf(declaration);
            if (name !== undefined) exported.set(declaration, name);
        }
        for (const [member, name] of membersIn(checker, source)) members.set(member, name);
    }
    const uses = usesIn(checker, sources);
    const unused = [
        ...[...exported].filter(([declaration]) => !uses.declarations.has(declaration)),
        ...[...members].filter(
            ([member]) =>
                !uses.declarations.has(member) && !readThroughAnother(checker, member, uses),
        ),
    ]
        .map(([declaration, name]) => [measured(declaration.getSourceFile().fileName), name])
        .filter(([path]) => path !== undefined)
        .map(([path, name]) => `${path}: ${name}`);
    return [...new Set(unused)].sort();
}

/** A program over sources held in memory: no library, and imports between the named files only. */
export function programOver(sources: Readonly<Record<string, string>>): ts.Program {
    const host: ts.CompilerHost = {
        getSourceFile: (name, version) => {
            const text = sources[name];
            return text === undefined ? undefined : ts.createSourceFile(name, text, version, true);
        },
        getDefaultLibFileName: () => "lib.d.ts",
        writeFile: () => undefined,
        getCurrentDirectory: () => "/",
        getCanonicalFileName: (name) => name,
        useCaseSensitiveFileNames: () => true,
        getNewLine: () => "\n",
        fileExists: (name) => sources[name] !== undefined,
        readFile: (name) => sources[name],
    };
    const options: ts.CompilerOptions = {
        noLib: true,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
    };
    return ts.createProgram(Object.keys(sources), options, host);
}
