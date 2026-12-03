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
  items: string[];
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
    purpose: "Cuestionario demostrativo sobre recuperación ante situaciones difíciles. No es la versión oficial.",
    items: [
      "Después de atravesar una situación complicada, normalmente consigo retomar mis actividades.",
      "Cuando paso por un momento difícil, me cuesta mucho recuperar mi equilibrio.",
      "Aunque surjan dificultades, suelo encontrar una forma de seguir adelante.",
      "Las experiencias complicadas hacen que me resulte difícil volver a sentirme bien.",
      "Con el tiempo, logro recuperarme después de enfrentar un problema.",
      "Cuando algo no sale como esperaba, tardo bastante en volver a sentirme en condiciones de continuar.",
    ],
  },
  "PTGI-21": {
    code: "PTGI-21",
    name: "Posttraumatic Growth Inventory (PTGI-21)",
    itemCount: 21,
    minimum: 0,
    maximum: 5,
    scaleDescription: "Escala de respuesta de 0 a 5",
    reverseItems: [],
    purpose: "Cuestionario demostrativo sobre cambios personales posteriores a experiencias difíciles. No es la versión oficial.",
    items: [
      "Después de una experiencia difícil, he aprendido a valorar más las pequeñas cosas de la vida.",
      "He reconocido con mayor claridad qué personas son importantes para mí.",
      "Me resulta más fácil expresar lo que siento a personas de confianza.",
      "He desarrollado una mayor comprensión de las dificultades que atraviesan otras personas.",
      "Ahora presto más atención al cuidado de mis relaciones personales.",
      "Valoro más el apoyo que recibo de las personas cercanas.",
      "Me siento con mayor disposición para pedir ayuda cuando la necesito.",
      "He considerado nuevas posibilidades para mi futuro.",
      "He revisado mis prioridades y lo que realmente considero importante.",
      "Me he animado a explorar actividades o intereses que antes no consideraba.",
      "He identificado oportunidades personales que antes pasaban desapercibidas.",
      "Reconozco capacidades personales que no sabía que podía desarrollar.",
      "Confío más en mi capacidad para afrontar nuevos desafíos.",
      "Me siento más preparado para manejar situaciones inesperadas.",
      "He aprendido a reconocer mis propios recursos para resolver dificultades.",
      "Tengo una mayor conciencia de mi fortaleza personal.",
      "Presto más atención a las experiencias positivas de mi vida cotidiana.",
      "Dedico más tiempo a reflexionar sobre el sentido de mis experiencias.",
      "He reconsiderado qué aspectos dan significado a mi vida.",
      "Mis convicciones personales se han vuelto más claras para mí.",
      "Tengo una idea más definida de la dirección que deseo dar a mi vida.",
    ],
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
