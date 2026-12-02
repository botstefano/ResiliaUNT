export type EarlyWarningSignal = {
  code: "BRS_DESCENSO" | "INTRUSIVOS_7D" | "REGISTRO_HABITOS";
  title: string;
  detail: string;
  referenceDate?: string;
};

export type EarlyWarningInput = {
  currentBrs?: number | null;
  previousBrs?: number | null;
  currentBrsDate?: string;
  intrusiveDailyAverage?: number | null;
  intrusiveReferenceDate?: string;
  recentHabitDays?: number | null;
  historicalHabitDaysPer30?: number | null;
};

function valid(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function value(value: number): string {
  return Number(value.toFixed(2)).toString();
}

/**
 * Operational rules from the ResiliaUNT report.
 * Priority is reached only when at least two of the three signals are present.
 */
export function calculateEarlyWarningSignals(input: EarlyWarningInput): EarlyWarningSignal[] {
  const signals: EarlyWarningSignal[] = [];

  if (valid(input.currentBrs) && valid(input.previousBrs)) {
    const decline = input.previousBrs - input.currentBrs;
    if (decline >= 0.5) {
      signals.push({
        code: "BRS_DESCENSO",
        title: "Descenso de resiliencia BRS",
        detail: "BRS pasó de " + value(input.previousBrs) + " a " +
          value(input.currentBrs) + " (descenso de " + value(decline) + " puntos).",
        referenceDate: input.currentBrsDate,
      });
    }
  }

  if (valid(input.intrusiveDailyAverage) && input.intrusiveDailyAverage > 5) {
    signals.push({
      code: "INTRUSIVOS_7D",
      title: "Pensamientos intrusivos por encima del umbral provisional",
      detail: value(input.intrusiveDailyAverage) +
        " por día en la última evaluación con referencia de 7 días.",
      referenceDate: input.intrusiveReferenceDate,
    });
  }

  if (
    valid(input.recentHabitDays)
    && valid(input.historicalHabitDaysPer30)
    && input.historicalHabitDaysPer30 > 0
    && input.recentHabitDays < input.historicalHabitDaysPer30 * 0.5
  ) {
    signals.push({
      code: "REGISTRO_HABITOS",
      title: "Menor frecuencia de registro de hábitos",
      detail: input.recentHabitDays + " días registrados en los últimos 30; por debajo del 50% de la media histórica comparable (" +
        value(input.historicalHabitDaysPer30) + " días por cada 30, calculada sobre los 90 días anteriores).",
    });
  }

  return signals;
}

export function isPriorityReview(signals: EarlyWarningSignal[]): boolean {
  return signals.length >= 2;
}
