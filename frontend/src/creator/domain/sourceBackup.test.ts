import { describe, expect, it } from "vitest";
import {
  deleteBackup,
  removeBackups,
  removeCurrentBackup,
  restoreOffer,
  writeBackup,
  type BackupStorage,
} from "./sourceBackup";

function memory(): BackupStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => void values.set(k, v),
    removeItem: (k) => void values.delete(k),
  };
}

const backup = (source: string, at = 1, savedSource = "saved") => ({ source, savedSource, at });

describe("source backups", () => {
  it("offers a backup that differs from the saved source, per user and transform", () => {
    const s = memory();
    writeBackup(s, "u1", 1, backup("edited"));
    expect(restoreOffer(s, "u2", 1, "saved")).toBeNull();
    expect(restoreOffer(s, "u1", 2, "saved")).toBeNull();
    expect(restoreOffer(s, "u1", 1, "saved")).toEqual({ backup: backup("edited"), savedChanged: false });
    expect(restoreOffer(s, "u1", 1, "newer")?.savedChanged).toBe(true);
  });

  it("ignores line endings and drops a backup that matches", () => {
    const s = memory();
    writeBackup(s, "u", 1, backup("a\r\nb", 1, "x\ny"));
    expect(restoreOffer(s, "u", 1, "a\nb")).toBeNull();
    expect(s.values.size).toBe(0);
    writeBackup(s, "u", 1, backup("new", 2, "x\r\ny"));
    expect(restoreOffer(s, "u", 1, "x\ny")?.savedChanged).toBe(false);
  });

  it("sets an offered backup aside from later edits and their undo", () => {
    const s = memory();
    writeBackup(s, "u", 1, backup("first", 1));
    restoreOffer(s, "u", 1, "saved");
    writeBackup(s, "u", 1, backup("second", 2));
    expect(restoreOffer(s, "u", 1, "saved")?.backup.source).toBe("second");
    writeBackup(s, "u", 1, backup("third", 3));
    removeCurrentBackup(s, "u", 1);
    expect(restoreOffer(s, "u", 1, "saved")?.backup.source).toBe("second");
  });

  it("deletes only the offered backup, and everything on save or discard", () => {
    const s = memory();
    writeBackup(s, "u", 1, backup("first", 1));
    restoreOffer(s, "u", 1, "saved");
    writeBackup(s, "u", 1, backup("second", 2));
    deleteBackup(s, "u", 1, restoreOffer(s, "u", 1, "saved")!.backup);
    expect(restoreOffer(s, "u", 1, "saved")?.backup.source).toBe("first");
    removeBackups(s, "u", 1);
    expect(s.values.size).toBe(0);
  });

  it("does not throw when storage does or holds rubbish", () => {
    const fail = () => {
      throw new Error("QuotaExceededError");
    };
    const broken: BackupStorage = { getItem: fail, setItem: fail, removeItem: fail };
    expect(() => writeBackup(broken, "u", 1, backup("a"))).not.toThrow();
    expect(() => removeBackups(broken, "u", 1)).not.toThrow();
    expect(restoreOffer(broken, "u", 1, "saved")).toBeNull();
    const s = memory();
    s.setItem("audio-dsp-source-backup:u:1", "not json");
    expect(restoreOffer(s, "u", 1, "saved")).toBeNull();
  });
});
