import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { recordEvidence, reportEvidence } from "./dialogue.mjs";

export const evidenceFields = {
  caseId: Type.Integer({ minimum: 1 }),
  round: Type.Integer({ minimum: 0 }),
  suggestedCause: Type.Optional(StringEnum(["unknown", "misuse", "wear", "shared"])),
  evidenceKind: Type.Optional(StringEnum(["firsthand_event", "documented_finding", "hypothesis", "none"], {
    description: "评估原文的证据强度：亲历的致损事件、记录载明的故障成因、未证实的推测、或没有原因线索。仅有归属、故障表现或使用影响选 none。",
  })),
  evidenceQuote: Type.Optional(Type.String({ maxLength: 300, description: "支持原因判断的本轮逐字引文，保留否定、猜测和前后条件" })),
  nextQuestion: Type.Optional(Type.String({ maxLength: 140, description: "当故障是否发生仍不明确时，针对症状、复现或使用影响的一句新问题" })),
};

export const initialEvidenceFields = {
  evidenceQuote: evidenceFields.evidenceQuote,
  evidenceKind: evidenceFields.evidenceKind,
  nextQuestion: evidenceFields.nextQuestion,
  faultQuote: Type.Optional(Type.String({ maxLength: 300, description: "如故障现象不在本轮原话，而是在刚回查的当前报修中，填写包含设施和实测现象的逐字引文。" })),
  scopeQuote: Type.Optional(Type.String({ maxLength: 300, description: "other 类设施需引用本轮或刚核实的原话，说明由谁交付、公共部位或属于房屋结构。归属未明先询问，等待真实回复后再提交。" })),
  facilityQuote: Type.Optional(Type.String({ maxLength: 1500, description: "混合诉求时逐字摘录本轮完整的公寓设施报修部分，保留因果、猜测、否定和修饰，排除其他事项。" })),
};

// Pin case and round to what the human actually saw before this model run started.
export function evidenceTurn(text: string, cases: Array<{ id: number, roomId: string, asset: string, round: number }>) {
  let used = false;
  return (db, params) => {
    const assessment = cases.find(a => a.id === params.caseId && a.roomId === params.roomId && a.round === params.round);
    if (!text || used || !assessment) return { action: "await_resident", basis: "请等待住户对当前轮次的实际回答。" };
    const { facilityQuote, otherRequestReply, ...answerParams } = params;
    const answer = reportEvidence(text, assessment.asset, facilityQuote, Boolean(otherRequestReply));
    if (!answer) return { action: "await_resident", basis: "当前消息没有可归入本项核验的原话。请继续处理住户当前的诉求。" };
    used = true;
    const result = recordEvidence(db, "pi", { ...answerParams, answer });
    return otherRequestReply ? { ...result, otherRequestReply } : result;
  };
}
