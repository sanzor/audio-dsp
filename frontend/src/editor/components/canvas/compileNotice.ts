import type { CompileGraphResult } from "@/editor/audio/pipeline/runPipeline";

export interface CompileNotice {
  ok: boolean;
  message: string;
}

export function compileNoticeFor(result: CompileGraphResult): CompileNotice {
  return result.ok
    ? { ok: true, message: "Compile succeeded" }
    : { ok: false, message: `Compile failed: ${result.detail}` };
}
