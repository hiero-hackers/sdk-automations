# Contracts

No implementation and no check, no entry: a page arrives here only with code that enforces its
subject and a check that locks its vocabulary or shape. Until then it belongs in
[`../guides/`](../guides/).

| Document | The check that reads it |
|---|---|
| [`taxonomy.md`](taxonomy.md) | `packages/dev/checks/test/doc-drift.test.ts` — every state-diagram edge equals a `PROFILE_EDGES` row |
| [`catalogue.md`](catalogue.md) | `packages/dev/checks/test/catalogue-drift.test.ts` — the four closed lists, and each intent's idempotency class, action class, and permission |
| [`facts.md`](facts.md) | `packages/dev/checks/test/catalogue-drift.test.ts` — the producer table's columns are the projection and every fact group, exactly |
| [`contract.md`](contract.md) | `packages/dev/checks/test/contract-drift.test.ts` — §1's interfaces are the declaration's fields, exactly |
| [`safety.md`](safety.md) | `packages/dev/checks/test/safety-drift.test.ts` — refusal and record-only code tables, exactly |
