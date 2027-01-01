import type { CompileGraphResult } from "@/editor/audio/pipeline/runPipeline";
import { WAITING_FOR_TRANSFORMS } from "@/editor/audio/pipeline/compileWaiter";

export interface CompileNotice {
  ok: boolean;
  message: string;
  pending?: boolean;
}

export function compileNoticeFor(result: CompileGraphResult): CompileNotice {
  return result.ok
    ? { ok: true, message: "Compile succeeded" }
    : { ok: false, message: `Compile failed: ${result.detail}` };
}

export const WAITING_NOTICE: CompileNotice = {
  ok: true,
  pending: true,
  message: WAITING_FOR_TRANSFORMS,
};
