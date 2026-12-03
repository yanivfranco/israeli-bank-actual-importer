import { ActualImporter, ActualImporterConfig, buildImportedId, CompanyTypes } from "../src";
import { Account } from "@actual-app/api";
import { Transaction as ScraperTransaction } from "israeli-bank-scrapers/lib/transactions";

// Same implementation as @actual-app/api utils.amountToInteger
const amountToInteger = (amount: number) => Math.round(amount * 100);
const fakeApi = { utils: { amountToInteger } } as any;

const config: ActualImporterConfig = {
  actualDataDir: "actualDataDir",
  actualPassword: "actualPassword",
  actualSyncId: "actualSyncId",
  actualUrl: "actualUrl",
  showLogs: false,
  scrappers: [
    {
      actualAccountType: "checking" as Account["type"],
      options: { startDate: new Date("2023-01-01T00:00:00Z"), companyId: CompanyTypes.yahav },
      credentials: { username: "username", password: "password" },
    },
  ],
};

const txn = (overrides: Partial<ScraperTransaction> = {}): ScraperTransaction =>
  ({
    type: "normal",
    identifier: "REF-1",
    date: "2026-11-08T22:00:00.000Z",
    processedDate: "2026-11-08T22:00:00.000Z",
    originalAmount: -100,
    originalCurrency: "ILS",
    chargedAmount: -100,
    description: "Some payee",
    memo: "memo",
    status: "completed",
    ...overrides,
  }) as ScraperTransaction;

const mapTxns = (txns: ScraperTransaction[]) =>
  (new ActualImporter(config) as any).createActualTxnsFromScraperTxns("acc-1", txns, fakeApi);

describe("buildImportedId", () => {
  it("renders the date in Asia/Jerusalem (winter, UTC+2) near midnight", () => {
    expect(buildImportedId("REF-1", "2026-11-08T22:00:00.000Z", -100, amountToInteger)).toBe(
      "REF-1|2026-11-09|-10000",
    );
  });

  it("renders the date in Asia/Jerusalem (summer, UTC+3) near midnight", () => {
    expect(buildImportedId("REF-1", "2026-07-31T21:30:00.000Z", 12.34, amountToInteger)).toBe(
      "REF-1|2026-08-01|1234",
    );
  });

  it("accepts Date objects", () => {
    expect(buildImportedId(42, new Date("2026-11-08T22:00:00.000Z"), 5, amountToInteger)).toBe("42|2026-11-09|500");
  });

  it("gives different ids for the same identifier in different months", () => {
    const a = buildImportedId("REF-1", "2026-10-09T21:00:00.000Z", -50, amountToInteger);
    const b = buildImportedId("REF-1", "2026-11-09T22:00:00.000Z", -50, amountToInteger);
    expect(a).toBe("REF-1|2026-10-10|-5000");
    expect(b).toBe("REF-1|2026-11-10|-5000");
    expect(a).not.toBe(b);
  });

  it("gives different ids for the same identifier on the same day with different amounts", () => {
    const a = buildImportedId("REF-1", "2026-11-08T22:00:00.000Z", -50, amountToInteger);
    const b = buildImportedId("REF-1", "2026-11-08T22:00:00.000Z", -60.5, amountToInteger);
    expect(a).toBe("REF-1|2026-11-09|-5000");
    expect(b).toBe("REF-1|2026-11-09|-6050");
    expect(a).not.toBe(b);
  });

  it("handles negative amounts with rounding like amountToInteger", () => {
    expect(buildImportedId("X", "2026-01-15T10:00:00.000Z", -0.1 - 0.2, amountToInteger)).toBe("X|2026-01-15|-30");
  });

  it("throws on an invalid date", () => {
    expect(() => buildImportedId("X", "not-a-date", 1, amountToInteger)).toThrow();
  });
});

describe("createActualTxnsFromScraperTxns", () => {
  it("skips pending transactions and keeps completed ones", () => {
    const result = mapTxns([
      txn({ identifier: "A", status: "completed" as any }),
      txn({ identifier: "B", status: "pending" as any }),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].imported_id).toBe("A|2026-11-09|-10000");
  });

  it("maps a completed transaction with the new imported_id and unchanged fields", () => {
    const [mapped] = mapTxns([txn({ identifier: "A", chargedAmount: -12.5, date: "2026-07-31T21:30:00.000Z" })]);
    expect(mapped).toEqual({
      imported_id: "A|2026-08-01|-1250",
      payee_name: "Some payee",
      account: "acc-1",
      date: new Date("2026-07-31T21:30:00.000Z"),
      amount: -1250,
      notes: "memo",
      imported_payee: "Some payee",
      cleared: true,
    });
  });

  it("uses the same integer for imported_id and amount", () => {
    const [mapped] = mapTxns([txn({ chargedAmount: -19.99 })]);
    expect(mapped.amount).toBe(-1999);
    expect(mapped.imported_id.split("|")[2]).toBe(String(mapped.amount));
  });

  it("gives distinct ids to a recurring charge that reuses the identifier every month", () => {
    const result = mapTxns([
      txn({ identifier: "INS", date: "2026-09-09T21:00:00.000Z", chargedAmount: -80 }),
      txn({ identifier: "INS", date: "2026-10-09T21:00:00.000Z", chargedAmount: -80 }),
      txn({ identifier: "INS", date: "2026-11-09T22:00:00.000Z", chargedAmount: -80 }),
    ]);
    expect(result.map((t: any) => t.imported_id)).toEqual([
      "INS|2026-09-10|-8000",
      "INS|2026-10-10|-8000",
      "INS|2026-11-10|-8000",
    ]);
  });

  it("still skips completed transactions without an identifier", () => {
    const result = mapTxns([txn({ identifier: undefined }), txn({ identifier: "A" })]);
    expect(result).toHaveLength(1);
    expect(result[0].imported_id).toBe("A|2026-11-09|-10000");
  });
});
