import { describe, expect, it } from "vitest";
import {
  calculateEarlyWarningSignals,
  isPriorityReview,
} from "../src/lib/analytics/early-warning";

describe("motor de alerta temprana", () => {
  it("activa el BRS solo si el descenso es de al menos 0.5 puntos", () => {
    expect(calculateEarlyWarningSignals({
      previousBrs: 3.5,
      currentBrs: 3,
      currentBrsDate: "2026-11-20",
    }).map((signal) => signal.code)).toContain("BRS_DESCENSO");

    expect(calculateEarlyWarningSignals({
      previousBrs: 3.5,
      currentBrs: 3.01,
    }).map((signal) => signal.code)).not.toContain("BRS_DESCENSO");
  });

  it("activa intrusivos solo por encima de 5 en referencia de 7 días", () => {
    expect(calculateEarlyWarningSignals({
      intrusiveDailyAverage: 5.01,
      intrusiveReferenceDate: "2026-11-25",
    }).map((signal) => signal.code)).toContain("INTRUSIVOS_7D");

    expect(calculateEarlyWarningSignals({
      intrusiveDailyAverage: 5,
    }).map((signal) => signal.code)).not.toContain("INTRUSIVOS_7D");
  });

  it("compara días distintos de registro con la mitad de la media histórica comparable", () => {
    expect(calculateEarlyWarningSignals({
      recentHabitDays: 4,
      historicalHabitDaysPer30: 10,
    }).map((signal) => signal.code)).toContain("REGISTRO_HABITOS");

    expect(calculateEarlyWarningSignals({
      recentHabitDays: 5,
      historicalHabitDaysPer30: 10,
    }).map((signal) => signal.code)).not.toContain("REGISTRO_HABITOS");

    expect(calculateEarlyWarningSignals({
      recentHabitDays: 0,
      historicalHabitDaysPer30: 0,
    }).map((signal) => signal.code)).not.toContain("REGISTRO_HABITOS");
  });

  it("marca revisión prioritaria solo cuando hay al menos dos señales", () => {
    const oneSignal = calculateEarlyWarningSignals({ intrusiveDailyAverage: 6 });
    const twoSignals = calculateEarlyWarningSignals({
      intrusiveDailyAverage: 6,
      previousBrs: 3.8,
      currentBrs: 3.2,
    });
    expect(oneSignal).toHaveLength(1);
    expect(isPriorityReview(oneSignal)).toBe(false);
    expect(twoSignals).toHaveLength(2);
    expect(isPriorityReview(twoSignals)).toBe(true);
  });

  it("no genera señales cuando faltan mediciones comparables", () => {
    expect(calculateEarlyWarningSignals({})).toEqual([]);
  });
});
