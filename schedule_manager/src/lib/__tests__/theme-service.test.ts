import { describe, expect, it } from "vitest";
import {
  ThemeError,
  computeCompactedMoves,
  computeReorderMoves,
  deriveTopicStatus,
  normalizeThemeTitle,
  parseThemesCsv,
  validateReorderPositions,
} from "../theme-service";
import { themeActionSchema } from "../validation";

describe("normalizeThemeTitle", () => {
  it("trims leading and trailing whitespace", () => {
    expect(normalizeThemeTitle("   AIと仕事  ")).toBe("AIと仕事");
  });
});

describe("deriveTopicStatus", () => {
  it("returns COMPLETED when any attempt succeeded", () => {
    expect(
      deriveTopicStatus({
        status: "CONFIRMED",
        attempts: [{ success: false }, { success: true }],
      }),
    ).toBe("COMPLETED");
  });

  it("returns BOOKED when CONFIRMED without successful attempts", () => {
    expect(
      deriveTopicStatus({
        status: "CONFIRMED",
        attempts: [],
      }),
    ).toBe("BOOKED");
  });

  it("returns RETRY when DRAFT with failed attempts", () => {
    expect(
      deriveTopicStatus({
        status: "DRAFT",
        attempts: [{ success: false }],
      }),
    ).toBe("RETRY");
  });

  it("returns BOOKED when DRAFT with no attempts", () => {
    expect(
      deriveTopicStatus({
        status: "DRAFT",
        attempts: [],
      }),
    ).toBe("BOOKED");
  });
});

describe("parseThemesCsv", () => {
  it("parses UTF-8 BOM, CRLF line endings, quoted commas, and skips empty titles", () => {
    const csv =
      "\uFEFFteam,order,title,description\r\n" +
      'A,2,"リモートワーク, 生産性","利点と課題を議論"\r\n' +
      "A,1,生成AIの活用,\r\n" +
      "B,1,,説明だけあるが空タイトルなので無視\r\n" +
      'B,3,"都市交通","自転車, 電車, バスの比較"\r\n';

    const rows = parseThemesCsv(csv);
    expect(rows).toEqual([
      {
        team: "A",
        order: 1,
        title: "生成AIの活用",
        description: "",
        pro: "",
        con: "",
        lineNumber: 3,
      },
      {
        team: "A",
        order: 2,
        title: "リモートワーク, 生産性",
        description: "利点と課題を議論",
        pro: "",
        con: "",
        lineNumber: 2,
      },
      {
        team: "B",
        order: 3,
        title: "都市交通",
        description: "自転車, 電車, バスの比較",
        pro: "",
        con: "",
        lineNumber: 5,
      },
    ]);
  });

  it("parses team,order,title,pro,con CSV format", () => {
    const csv =
      "team,order,title,pro,con\n" +
      "A,1,テーマA,賛成の理由,反対の理由\n";

    expect(parseThemesCsv(csv)).toEqual([
      {
        team: "A",
        order: 1,
        title: "テーマA",
        description: "",
        pro: "賛成の理由",
        con: "反対の理由",
        lineNumber: 2,
      },
    ]);
  });

  it("rejects invalid headers", () => {
    expect(() =>
      parseThemesCsv("group,pos,name,desc\nA,1,テーマ1,説明\n"),
    ).toThrow(ThemeError);
  });

  it("rejects CSV where all rows have empty titles", () => {
    expect(() =>
      parseThemesCsv("team,order,title,description\nA,1,,\nB,1,,\n"),
    ).toThrow("取り込み可能なテーマ（titleが空でない行）がありません。");
  });

  it("rejects duplicate titles inside CSV after trimming", () => {
    const csv =
      "team,order,title,description\n" +
      "A,1,同じテーマ,説明1\n" +
      "B,1, 同じテーマ ,説明2\n";
    expect(() => parseThemesCsv(csv)).toThrow("テーマ名が重複しています");
  });

  it("rejects duplicate (team, order) inside CSV", () => {
    const csv =
      "team,order,title,description\n" +
      "A,1,テーマ1,説明1\n" +
      "A,1,テーマ2,説明2\n";
    expect(() => parseThemesCsv(csv)).toThrow("order=1 が重複しています");
  });

  it("rejects non-positive or non-integer order values", () => {
    expect(() =>
      parseThemesCsv("team,order,title,description\nA,0,テーマ1,説明1\n"),
    ).toThrow("order は1以上の整数で指定してください");
    expect(() =>
      parseThemesCsv("team,order,title,description\nA,abc,テーマ1,説明1\n"),
    ).toThrow("order は1以上の整数で指定してください");
  });

  it("rejects missing team name on a row with title", () => {
    expect(() =>
      parseThemesCsv("team,order,title,description\n,1,テーマ1,説明1\n"),
    ).toThrow("team を入力してください");
  });
});

describe("FIFO reorder and position compaction", () => {
  it("validates exact permutation of current positions", () => {
    expect(validateReorderPositions([1, 2, 3], [3, 1, 2])).toEqual([3, 1, 2]);
    expect(() => validateReorderPositions([1, 2, 3], [1, 2])).toThrow(
      ThemeError,
    );
    expect(() => validateReorderPositions([1, 2, 3], [1, 1, 2])).toThrow(
      ThemeError,
    );
    expect(() => validateReorderPositions([1, 2, 3], [1, 2, 4])).toThrow(
      ThemeError,
    );
  });

  it("computes compacted sequential moves after FIFO dequeue or delete", () => {
    expect(computeCompactedMoves([2, 3, 5])).toEqual([
      { from: 2, to: 1 },
      { from: 3, to: 2 },
      { from: 5, to: 3 },
    ]);
    expect(computeCompactedMoves([1, 2, 3])).toEqual([]);
  });

  it("computes reorder moves omitting unchanged positions", () => {
    expect(computeReorderMoves([3, 2, 1])).toEqual([
      { from: 3, to: 1 },
      { from: 1, to: 3 },
    ]);
    expect(computeReorderMoves([1, 2, 3])).toEqual([]);
  });
});

describe("themeActionSchema", () => {
  it("validates create, update, delete, reorder, and import_csv payloads", () => {
    expect(
      themeActionSchema.safeParse({
        action: "create",
        teamId: "team-a",
        title: "  新テーマ  ",
        description: "  説明  ",
      }),
    ).toMatchObject({
      success: true,
      data: {
        action: "create",
        teamId: "team-a",
        title: "新テーマ",
        description: "説明",
      },
    });

    expect(
      themeActionSchema.safeParse({
        action: "update",
        teamId: "team-a",
        position: 2,
        title: "更新テーマ",
      }).success,
    ).toBe(true);

    expect(
      themeActionSchema.safeParse({
        action: "delete",
        teamId: "team-a",
        position: 1,
      }).success,
    ).toBe(true);

    expect(
      themeActionSchema.safeParse({
        action: "reorder",
        teamId: "team-a",
        positions: [2, 1],
      }).success,
    ).toBe(true);

    expect(
      themeActionSchema.safeParse({
        action: "import_csv",
        csv: "team,order,title,description\nA,1,t,d",
      }).success,
    ).toBe(true);

    expect(
      themeActionSchema.safeParse({
        action: "create",
        teamId: "team-a",
        title: "   ",
      }).success,
    ).toBe(false);
  });
});
