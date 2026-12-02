import { describe, expect, it } from "vitest";
import {
  calculateAssessmentScore,
  validateAssessmentAnswers,
} from "../src/lib/assessments/instruments";

describe("instrumentos de ResiliaUNT", () => {
  it("valida seis respuestas BRS dentro de la escala 1–5", () => {
    expect(validateAssessmentAnswers("BRS-6", [1, 2, 3, 4, 5, 1])).toBe(true);
    expect(validateAssessmentAnswers("BRS-6", [1, 2, 3, 4, 5])).toBe(false);
    expect(validateAssessmentAnswers("BRS-6", [1, 2, 3, 4, 5, 6])).toBe(false);
  });

  it("invierte los ítems 2, 4 y 6 antes de calcular el promedio BRS", () => {
    expect(calculateAssessmentScore("BRS-6", [1, 1, 1, 1, 1, 1])).toBe(3.67);
    expect(calculateAssessmentScore("BRS-6", [3, 3, 3, 3, 3, 3])).toBe(3);
    expect(calculateAssessmentScore("BRS-6", [5, 1, 5, 1, 5, 1])).toBe(5);
  });

  it("suma las 21 respuestas PTGI sin crear subescalas", () => {
    expect(validateAssessmentAnswers("PTGI-21", Array(21).fill(5))).toBe(true);
    expect(calculateAssessmentScore("PTGI-21", Array(21).fill(5))).toBe(105);
    expect(calculateAssessmentScore("PTGI-21", Array(21).fill(0))).toBe(0);
  });

  it("rechaza una respuesta incompleta o fuera de la escala PTGI", () => {
    expect(validateAssessmentAnswers("PTGI-21", Array(20).fill(2))).toBe(false);
    expect(validateAssessmentAnswers("PTGI-21", [...Array(20).fill(2), 6])).toBe(false);
  });
});
