import { describe, expect, it } from "vitest";
import {
  average, indicatorStatus, latestByKey, lowerIsBetterPercentage, normalizeTo30Days,
  pearsonCorrelation, percentage, scaleToPercentage, targetAttainmentPercentage,
} from "../src/lib/analytics/kpi";

describe("cálculo de indicadores ResiliaUNT", () => {
  it("devuelve null cuando no hay observaciones", () => {
    expect(average([])).toBeNull();
  });

  it("calcula un promedio aritmético", () => {
    expect(average([40, 50, 60])).toBe(50);
  });

  it("normaliza la frecuencia a 30 días", () => {
    expect(normalizeTo30Days(6, 15)).toBe(12);
  });

  it("no divide cuando el período de referencia es inválido", () => {
    expect(normalizeTo30Days(6, 0)).toBeNull();
  });

  it("calcula porcentajes y protege denominadores vacíos", () => {
    expect(percentage(3, 4)).toBe(75);
    expect(percentage(0, 0)).toBeNull();
  });

  it("convierte una escala acotada a porcentaje y limita los extremos", () => {
    expect(scaleToPercentage(4, 1, 5)).toBe(75);
    expect(scaleToPercentage(0.8, 0, 1)).toBe(80);
    expect(scaleToPercentage(6, 1, 5)).toBe(100);
    expect(scaleToPercentage(null, 1, 5)).toBeNull();
    expect(scaleToPercentage(3, 5, 1)).toBeNull();
  });

  it("convierte frecuencias menores en un índice favorable", () => {
    expect(lowerIsBetterPercentage(0, 5)).toBe(100);
    expect(lowerIsBetterPercentage(2.5, 5)).toBe(50);
    expect(lowerIsBetterPercentage(6, 5)).toBe(0);
    expect(lowerIsBetterPercentage(null, 5)).toBeNull();
  });

  it("calcula el avance de una meta operativa con tope de 100%", () => {
    expect(targetAttainmentPercentage(2.5, 5)).toBe(50);
    expect(targetAttainmentPercentage(8, 5)).toBe(100);
    expect(targetAttainmentPercentage(null, 5)).toBeNull();
  });

  it("conserva solo la observación más reciente por estudiante", () => {
    const rows = [
      { student: 1, date: 20260110, active: true },
      { student: 1, date: 20260210, active: false },
      { student: 2, date: 20260205, active: true },
    ];
    const latest = latestByKey(rows, (row) => row.student, (row) => row.date);
    expect(latest).toHaveLength(2);
    expect(latest.find((row) => row.student === 1)?.active).toBe(false);
    expect(latest.find((row) => row.student === 2)?.active).toBe(true);
  });

  it("calcula una correlación positiva perfecta", () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(pearsonCorrelation(values, values)).toBeCloseTo(1, 8);
  });

  it("calcula una correlación negativa perfecta", () => {
    const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const y = [...x].reverse();
    expect(pearsonCorrelation(x, y)).toBeCloseTo(-1, 8);
  });

  it("no informa correlación con menos de diez pares o sin variabilidad", () => {
    expect(pearsonCorrelation([1, 2, 3], [2, 4, 6])).toBeNull();
    expect(pearsonCorrelation(Array(10).fill(1), Array(10).fill(3))).toBeNull();
  });
});


describe("clasificación de estados descriptivos del informe", () => {
  it("clasifica BRS y PTGI con los rangos Excelente/Bueno/Malo", () => {
    expect(indicatorStatus(75.1, "resilience").label).toBe("Excelente");
    expect(indicatorStatus(75, "resilience").label).toBe("Bueno");
    expect(indicatorStatus(50, "resilience").label).toBe("Bueno");
    expect(indicatorStatus(49.9, "resilience").label).toBe("Malo");
  });

  it("clasifica intrusivos, metas y red de apoyo con Bueno/Regular/Malo", () => {
    expect(indicatorStatus(70.1, "operational").label).toBe("Bueno");
    expect(indicatorStatus(70, "operational").label).toBe("Regular");
    expect(indicatorStatus(50, "operational").label).toBe("Regular");
    expect(indicatorStatus(49.9, "operational").label).toBe("Malo");
  });

  it("marca como Sin datos los indicadores sin porcentaje calculable", () => {
    expect(indicatorStatus(null, "resilience")).toEqual({
      label: "Sin datos",
      tone: "unavailable",
    });
  });
});
