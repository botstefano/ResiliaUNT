/*
  RESILIAUNT — Suite de validación post-ETL
  Script: 006_validaciones.sql
  Ejecutar después de 004_etl_resiliencia.sql.
*/
SET NOCOUNT ON;
GO

/* 1. Conteos de origen y destino por hecho según reglas de publicación. */
SELECT
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.evaluacion_clinica) AS clinica_oltp,
    (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_evaluacion_clinica) AS clinica_dm,
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.sesion_terapia WHERE estado=N'Realizada') AS sesiones_realizadas_oltp,
    (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_sesion_terapia) AS sesiones_dm,
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_diario WHERE id_habito IS NOT NULL AND intensidad IS NOT NULL AND dias_registrados=1) AS habitos_validos_oltp,
    (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_registro_habitos) AS habitos_dm,
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_meta_diaria) AS metas_oltp,
    (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_metas) AS metas_dm,
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_diario WHERE red_apoyo IS NOT NULL) AS red_apoyo_oltp,
    (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_red_apoyo) AS red_apoyo_dm,
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.evaluacion_resiliencia b WHERE b.estado_evaluacion=N'Validada' AND b.consentimiento_registrado=1
        AND (SELECT COUNT_BIG(*) FROM oltp_resiliencia.detalle_respuesta_brs d WHERE d.id_evaluacion_brs=b.id_evaluacion_brs)=6) AS brs_validas_oltp,
    (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_evaluacion_resiliencia) AS brs_dm,
    (SELECT COUNT_BIG(*) FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico c WHERE c.estado_evaluacion=N'Validada' AND c.consentimiento_registrado=1
        AND (SELECT COUNT_BIG(*) FROM oltp_resiliencia.detalle_respuesta_ptgi d WHERE d.id_evaluacion_cpt=c.id_evaluacion_cpt)=21) AS ptgi_validas_oltp,
    (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_crecimiento_postraumatico) AS ptgi_dm;
GO

/* 2. Comprobación de dimensiones SCD2: una sola versión actual por código. */
SELECT e.codigo_universitario,COUNT(d.estudiante_key) AS versiones_actuales
FROM oltp_resiliencia.estudiante e
LEFT JOIN datamart_resiliencia.dim_estudiante d
    ON d.codigo_universitario=e.codigo_universitario AND d.es_actual=1
WHERE e.activo=1
GROUP BY e.codigo_universitario
HAVING COUNT(d.estudiante_key)<>1;
GO

/* 3. BRS: seis respuestas únicas por aplicación publicada; puntaje entre 1 y 5. */
SELECT b.id_evaluacion_brs,b.estado_evaluacion,b.consentimiento_registrado,
       COUNT(d.id_respuesta) AS respuestas,
       b.puntaje_brs_promedio
FROM oltp_resiliencia.evaluacion_resiliencia b
LEFT JOIN oltp_resiliencia.detalle_respuesta_brs d
    ON d.id_evaluacion_brs=b.id_evaluacion_brs
WHERE b.estado_evaluacion=N'Validada'
GROUP BY b.id_evaluacion_brs,b.estado_evaluacion,b.consentimiento_registrado,b.puntaje_brs_promedio
HAVING b.consentimiento_registrado<>1
    OR COUNT(d.id_respuesta)<>6
    OR b.puntaje_brs_promedio IS NULL
    OR b.puntaje_brs_promedio NOT BETWEEN 1 AND 5;
GO

/* 4. PTGI: 21 respuestas únicas; puntaje global entre 0 y 105. */
SELECT c.id_evaluacion_cpt,c.estado_evaluacion,c.consentimiento_registrado,
       COUNT(d.id_respuesta) AS respuestas,c.puntaje_total_cpt
FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico c
LEFT JOIN oltp_resiliencia.detalle_respuesta_ptgi d
    ON d.id_evaluacion_cpt=c.id_evaluacion_cpt
WHERE c.estado_evaluacion=N'Validada'
GROUP BY c.id_evaluacion_cpt,c.estado_evaluacion,c.consentimiento_registrado,c.puntaje_total_cpt
HAVING c.consentimiento_registrado<>1
    OR COUNT(d.id_respuesta)<>21
    OR c.puntaje_total_cpt IS NULL
    OR c.puntaje_total_cpt NOT BETWEEN 0 AND 105;
GO

/* 5. Huérfanos de claves sustitutas (FK también los impiden a nivel de base de datos). */
SELECT N'fact_evaluacion_clinica.estudiante' AS validacion,COUNT_BIG(*) AS huerfanos
FROM datamart_resiliencia.fact_evaluacion_clinica f
LEFT JOIN datamart_resiliencia.dim_estudiante d ON d.estudiante_key=f.estudiante_key
WHERE d.estudiante_key IS NULL
UNION ALL
SELECT N'fact_registro_habitos.habito',COUNT_BIG(*)
FROM datamart_resiliencia.fact_registro_habitos f
LEFT JOIN datamart_resiliencia.dim_habito d ON d.habito_key=f.habito_key
WHERE d.habito_key IS NULL
UNION ALL
SELECT N'fact_metas.categoria',COUNT_BIG(*)
FROM datamart_resiliencia.fact_metas f
LEFT JOIN datamart_resiliencia.dim_meta_categoria d ON d.meta_key=f.meta_key
WHERE d.meta_key IS NULL
UNION ALL
SELECT N'fact_red_apoyo.nivel',COUNT_BIG(*)
FROM datamart_resiliencia.fact_red_apoyo f
LEFT JOIN datamart_resiliencia.dim_red_apoyo d ON d.red_key=f.red_key
WHERE d.red_key IS NULL;
GO

/* 6. KPI: resultados independientes por instrumento/hecho. */
SELECT * FROM datamart_resiliencia.v_kpi1_brs;
SELECT * FROM datamart_resiliencia.v_kpi2_intrusivos WHERE periodo_referencia_dias=7;
SELECT * FROM datamart_resiliencia.v_kpi3_metas;
SELECT * FROM datamart_resiliencia.v_kpi4_interacciones;
SELECT * FROM datamart_resiliencia.v_mo_ptg01;
GO

/* 7. Auditoría de cargas ETL. */
SELECT TOP (20) *
FROM etl_resiliencia.ejecucion
ORDER BY id_ejecucion DESC;
GO
