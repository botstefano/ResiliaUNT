export type AssessmentCode = "BRS-6" | "PTGI-21";

export type AssessmentDefinition = {
  code: AssessmentCode;
  name: string;
  itemCount: number;
  minimum: number;
  maximum: number;
  scaleDescription: string;
  reverseItems: number[];
  purpose: string;
};

export const ASSESSMENT_DEFINITIONS: Record<AssessmentCode, AssessmentDefinition> = {
  "BRS-6": {
    code: "BRS-6",
    name: "Brief Resilience Scale (BRS-6)",
    itemCount: 6,
    minimum: 1,
    maximum: 5,
    scaleDescription: "Escala de respuesta de 1 a 5",
    reverseItems: [2, 4, 6],
    purpose: "Medida de resiliencia; promedio después de recodificar los ítems inversos.",
  },
  "PTGI-21": {
    code: "PTGI-21",
    name: "Posttraumatic Growth Inventory (PTGI-21)",
    itemCount: 21,
    minimum: 0,
    maximum: 5,
    scaleDescription: "Escala de respuesta de 0 a 5",
    reverseItems: [],
    purpose: "Medida complementaria de crecimiento postraumático; suma global de 21 respuestas.",
  },
};

export function validateAssessmentAnswers(code: AssessmentCode, answers: number[]): boolean {
  const definition = ASSESSMENT_DEFINITIONS[code];
  return answers.length === definition.itemCount
    && answers.every((answer) =>
      Number.isInteger(answer)
      && answer >= definition.minimum
      && answer <= definition.maximum
    );
}

export function calculateAssessmentScore(code: AssessmentCode, answers: number[]): number {
  if (!validateAssessmentAnswers(code, answers)) {
    throw new Error("La evaluación no contiene todas las respuestas válidas.");
  }

  if (code === "BRS-6") {
    const adjusted = answers.map((answer, index) =>
      definitionReverseItems.has(index + 1) ? 6 - answer : answer
    );
    const mean = adjusted.reduce((sum, answer) => sum + answer, 0) / adjusted.length;
    return Math.round(mean * 100) / 100;
  }

  return answers.reduce((sum, answer) => sum + answer, 0);
}

const definitionReverseItems = new Set<number>([2, 4, 6]);

export function formatAssessmentStatus(status: string): string {
  switch (status) {
    case "Incompleta":
      return "Pendiente de respuesta";
    case "Completa":
      return "Pendiente de revisión profesional";
    case "Validada":
      return "Revisada";
    default:
      return status;
  }
}
