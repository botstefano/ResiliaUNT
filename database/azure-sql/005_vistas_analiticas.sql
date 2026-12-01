/*
  RESILIAUNT — Capa semántica y consultas BI
  Script: 005_vistas_analiticas.sql
  Cada vista consulta un área/hecho a su propio grano.
  No se unen directamente varios hechos de distinto grano para evitar doble conteo.
*/
SET NOCOUNT ON;
GO

/* KPI 1: BRS promedio 1–5. Sin semáforo clínico ni puntos de corte. */
CREATE OR ALTER VIEW datamart_resiliencia.v_kpi1_brs
AS
SELECT
    i.codigo_instrumento,
    i.version_instrumento,
    COUNT_BIG(*) AS evaluaciones_validas,
    CAST(AVG(CAST(f.puntaje_brs_promedio AS DECIMAL(10,2))) AS DECIMAL(6,2)) AS kpi1_brs_promedio
FROM datamart_resiliencia.fact_evaluacion_resiliencia f
INNER JOIN datamart_resiliencia.dim_instrumento i
    ON i.instrumento_key=f.instrumento_key
GROUP BY i.codigo_instrumento,i.version_instrumento;
GO

/* KPI 2: promedio diario de pensamientos intrusivos agrupado por duración de referencia.
   Para comparar períodos equivalentes, filtrar periodo_referencia_dias=7. */
CREATE OR ALTER VIEW datamart_resiliencia.v_kpi2_intrusivos
AS
SELECT
    periodo_referencia_dias,
    COUNT_BIG(*) AS evaluaciones,
    CAST(AVG(CAST(pensamientos_intrusivos AS DECIMAL(10,2))) AS DECIMAL(8,2))
        AS kpi2_intrusivos_promedio_diario
FROM datamart_resiliencia.fact_evaluacion_clinica
GROUP BY periodo_referencia_dias;
GO

/* KPI 3: metas cumplidas / (cumplidas + pendientes) × 100. */
CREATE OR ALTER VIEW datamart_resiliencia.v_kpi3_metas
AS
SELECT
    CAST(SUM(CAST(metas_cumplidas AS DECIMAL(18,2))) AS DECIMAL(18,2)) AS metas_cumplidas,
    CAST(SUM(CAST(metas_pendientes AS DECIMAL(18,2))) AS DECIMAL(18,2)) AS metas_pendientes,
    CAST(
        100.0 * SUM(CAST(metas_cumplidas AS DECIMAL(18,2)))
        / NULLIF(SUM(CAST(metas_cumplidas+metas_pendientes AS DECIMAL(18,2))),0)
        AS DECIMAL(6,2)
    ) AS kpi3_metas_porcentaje
FROM datamart_resiliencia.fact_metas;
GO

/* KPI 4: promedio de interacciones sociales. Percepción de apoyo es complementaria,
   y se consulta por separado en v_panel_red_apoyo_percepcion. */
CREATE OR ALTER VIEW datamart_resiliencia.v_kpi4_interacciones
AS
SELECT
    COUNT_BIG(*) AS registros_diarios,
    CAST(AVG(CAST(interacciones_sociales AS DECIMAL(10,2))) AS DECIMAL(8,2))
        AS kpi4_interacciones_promedio
FROM datamart_resiliencia.fact_red_apoyo;
GO

/* MO-PTG-01: promedio del puntaje global PTGI-21 (0–105), separado de BRS.
   No calcula subescalas ni semáforo. */
CREATE OR ALTER VIEW datamart_resiliencia.v_mo_ptg01
AS
SELECT
    i.codigo_instrumento,
    i.version_instrumento,
    COUNT_BIG(*) AS evaluaciones_validas,
    CAST(AVG(CAST(f.puntaje_total_cpt AS DECIMAL(10,2))) AS DECIMAL(8,2))
        AS mo_ptg_01_promedio_global
FROM datamart_resiliencia.fact_crecimiento_postraumatico f
INNER JOIN datamart_resiliencia.dim_instrumento i
    ON i.instrumento_key=f.instrumento_key
GROUP BY i.codigo_instrumento,i.version_instrumento;
GO

/* R1: evolución clínica mensual. */
CREATE OR ALTER VIEW datamart_resiliencia.v_r1_evolucion_clinica_mensual
AS
SELECT
    t.anio,t.mes,
    COUNT_BIG(*) AS evaluaciones_clinicas,
    CAST(AVG(CAST(f.pensamientos_intrusivos AS DECIMAL(10,2))) AS DECIMAL(8,2))
        AS pensamientos_intrusivos_promedio_diario,
    MIN(f.periodo_referencia_dias) AS menor_periodo_referencia_dias,
    MAX(f.periodo_referencia_dias) AS mayor_periodo_referencia_dias
FROM datamart_resiliencia.fact_evaluacion_clinica f
INNER JOIN datamart_resiliencia.dim_tiempo t ON t.tiempo_key=f.tiempo_key
GROUP BY t.anio,t.mes;
GO

/* R2 — componente hábitos: días registrados por estudiante/mes.
   Se agrega primero al grano estudiante-mes. */
CREATE OR ALTER VIEW datamart_resiliencia.v_r2_habitos_estudiante_mes
AS
SELECT
    t.anio,t.mes,f.estudiante_key,
    SUM(CAST(f.dias_registrados AS BIGINT)) AS dias_registrados_habitos
FROM datamart_resiliencia.fact_registro_habitos f
INNER JOIN datamart_resiliencia.dim_tiempo t ON t.tiempo_key=f.tiempo_key
GROUP BY t.anio,t.mes,f.estudiante_key;
GO

/* R2 — componente clínico: intrusivos por estudiante/mes y período de referencia.
   Esta vista permanece separada de hábitos para evitar multiplicación de filas. */
CREATE OR ALTER VIEW datamart_resiliencia.v_r2_intrusivos_estudiante_mes
AS
SELECT
    t.anio,t.mes,f.estudiante_key,f.periodo_referencia_dias,
    AVG(CAST(f.pensamientos_intrusivos AS DECIMAL(10,2))) AS intrusivos_promedio_diario,
    COUNT_BIG(*) AS evaluaciones
FROM datamart_resiliencia.fact_evaluacion_clinica f
INNER JOIN datamart_resiliencia.dim_tiempo t ON t.tiempo_key=f.tiempo_key
GROUP BY t.anio,t.mes,f.estudiante_key,f.periodo_referencia_dias;
GO

/* R3: metas por categoría y mes. La red de apoyo se publica en otra vista. */
CREATE OR ALTER VIEW datamart_resiliencia.v_r3_metas_mensual
AS
SELECT
    t.anio,t.mes,m.categoria,
    SUM(CAST(f.metas_cumplidas AS BIGINT)) AS metas_cumplidas,
    SUM(CAST(f.metas_pendientes AS BIGINT)) AS metas_pendientes,
    CAST(
        100.0 * SUM(CAST(f.metas_cumplidas AS DECIMAL(18,2)))
        / NULLIF(SUM(CAST(f.metas_cumplidas+f.metas_pendientes AS DECIMAL(18,2))),0)
        AS DECIMAL(6,2)
    ) AS porcentaje_cumplimiento
FROM datamart_resiliencia.fact_metas f
INNER JOIN datamart_resiliencia.dim_tiempo t ON t.tiempo_key=f.tiempo_key
INNER JOIN datamart_resiliencia.dim_meta_categoria m ON m.meta_key=f.meta_key
GROUP BY t.anio,t.mes,m.categoria;
GO

/* Panel complementario de red: interacciones y nivel percibido. */
CREATE OR ALTER VIEW datamart_resiliencia.v_panel_red_apoyo_percepcion
AS
SELECT
    t.anio,t.mes,r.nivel AS nivel_percibido,
    COUNT_BIG(*) AS registros,
    CAST(AVG(CAST(f.interacciones_sociales AS DECIMAL(10,2))) AS DECIMAL(8,2))
        AS interacciones_promedio
FROM datamart_resiliencia.fact_red_apoyo f
INNER JOIN datamart_resiliencia.dim_tiempo t ON t.tiempo_key=f.tiempo_key
INNER JOIN datamart_resiliencia.dim_red_apoyo r ON r.red_key=f.red_key
GROUP BY t.anio,t.mes,r.nivel;
GO

/* R4: evolución del puntaje global PTGI por mes y versión. */
CREATE OR ALTER VIEW datamart_resiliencia.v_r4_crecimiento_postraumatico_mensual
AS
SELECT
    t.anio,t.mes,i.codigo_instrumento,i.version_instrumento,
    COUNT_BIG(*) AS evaluaciones_validas,
    CAST(AVG(CAST(f.puntaje_total_cpt AS DECIMAL(10,2))) AS DECIMAL(8,2))
        AS puntaje_global_promedio
FROM datamart_resiliencia.fact_crecimiento_postraumatico f
INNER JOIN datamart_resiliencia.dim_tiempo t ON t.tiempo_key=f.tiempo_key
INNER JOIN datamart_resiliencia.dim_instrumento i ON i.instrumento_key=f.instrumento_key
GROUP BY t.anio,t.mes,i.codigo_instrumento,i.version_instrumento;
GO

PRINT N'005_vistas_analiticas.sql: vistas KPI y reportes creadas/verificadas.';
GO
