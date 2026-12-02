USE ResiliaUNT_DB;
GO

/*
  RESILIAUNT — Suite integral de validación post-ETL
  Script: 006_validaciones.sql
  Ejecutar después de 004 (ETL), 005 (vistas) y de una carga ETL exitosa.
  Un resultado vacío en las consultas de anomalías significa que no se detectaron errores.
*/
SET NOCOUNT ON;
GO

/* 1. Inventario: 9 dimensiones y 7 hechos. */
SELECT
    s.name AS esquema,
    COUNT_BIG(*) AS cantidad_tablas
FROM sys.tables t
INNER JOIN sys.schemas s ON s.schema_id=t.schema_id
WHERE s.name IN (N'oltp_resiliencia',N'datamart_resiliencia',N'etl_resiliencia')
GROUP BY s.name
ORDER BY s.name;
GO

/* 2. Conteos OLTP vs. DataMart: cada hecho se compara con su filtro de publicación. */
SELECT N'fact_evaluacion_clinica' AS hecho,
       (SELECT COUNT_BIG(*) FROM oltp_resiliencia.evaluacion_clinica) AS filas_origen,
       (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_evaluacion_clinica) AS filas_destino
UNION ALL
SELECT N'fact_sesion_terapia',
       (SELECT COUNT_BIG(*) FROM oltp_resiliencia.sesion_terapia WHERE estado=N'Realizada'),
       (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_sesion_terapia)
UNION ALL
SELECT N'fact_registro_habitos',
       (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_habito),
       (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_registro_habitos)
UNION ALL
SELECT N'fact_metas',
       (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_meta_diaria),
       (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_metas)
UNION ALL
SELECT N'fact_red_apoyo',
       (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_diario WHERE red_apoyo IS NOT NULL),
       (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_red_apoyo)
UNION ALL
SELECT N'fact_evaluacion_resiliencia',
       (SELECT COUNT_BIG(*) FROM oltp_resiliencia.evaluacion_resiliencia b
        WHERE b.estado_evaluacion=N'Validada'
          AND b.consentimiento_registrado=1
          AND b.puntaje_brs_promedio BETWEEN 1 AND 5
          AND (SELECT COUNT_BIG(*) FROM oltp_resiliencia.detalle_respuesta_brs d
               WHERE d.id_evaluacion_brs=b.id_evaluacion_brs)=6),
       (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_evaluacion_resiliencia)
UNION ALL
SELECT N'fact_crecimiento_postraumatico',
       (SELECT COUNT_BIG(*) FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico c
        WHERE c.estado_evaluacion=N'Validada'
          AND c.consentimiento_registrado=1
          AND c.puntaje_total_cpt BETWEEN 0 AND 105
          AND (SELECT COUNT_BIG(*) FROM oltp_resiliencia.detalle_respuesta_ptgi d
               WHERE d.id_evaluacion_cpt=c.id_evaluacion_cpt)=21),
       (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_crecimiento_postraumatico);
GO

/* 3. Una versión actual por cada estudiante activo; debe devolver cero filas. */
SELECT
    e.codigo_universitario,
    COUNT(d.estudiante_key) AS versiones_actuales
FROM oltp_resiliencia.estudiante e
LEFT JOIN datamart_resiliencia.dim_estudiante d
    ON d.codigo_universitario=e.codigo_universitario
   AND d.es_actual=1
WHERE e.activo=1
GROUP BY e.codigo_universitario
HAVING COUNT(d.estudiante_key)<>1;
GO

/* 4. Cobertura temporal SCD2: ningún evento puede quedar fuera de la versión vigente en su fecha.
   Debe devolver cero filas. */
;WITH Eventos AS (
    SELECT N'evaluacion_clinica' AS origen,id_estudiante,fecha AS fecha_evento
    FROM oltp_resiliencia.evaluacion_clinica
    UNION ALL
    SELECT N'sesion_terapia',id_estudiante,CAST(fecha_hora_inicio AS DATE)
    FROM oltp_resiliencia.sesion_terapia
    UNION ALL
    SELECT N'registro_diario',id_estudiante,fecha
    FROM oltp_resiliencia.registro_diario
    UNION ALL
    SELECT N'registro_habito',id_estudiante,fecha
    FROM oltp_resiliencia.registro_habito
    UNION ALL
    SELECT N'evaluacion_resiliencia',id_estudiante,fecha
    FROM oltp_resiliencia.evaluacion_resiliencia
    UNION ALL
    SELECT N'evaluacion_crecimiento_postraumatico',id_estudiante,fecha
    FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico
)
SELECT e.origen,e.id_estudiante,e.fecha_evento
FROM Eventos e
INNER JOIN oltp_resiliencia.estudiante o ON o.id_estudiante=e.id_estudiante
WHERE o.activo=1
  AND NOT EXISTS (
      SELECT 1
      FROM datamart_resiliencia.dim_estudiante d
      WHERE d.codigo_universitario=o.codigo_universitario
        AND d.fecha_inicio_vigencia<=e.fecha_evento
        AND (d.fecha_fin_vigencia IS NULL OR e.fecha_evento<=d.fecha_fin_vigencia)
  );
GO

/* 5. Integridad referencial de TODAS las claves dimensionales de los 7 hechos.
   La consulta debe devolver cero en todas las filas. */
SELECT N'fact_evaluacion_clinica.tiempo' AS relacion,COUNT_BIG(*) AS huerfanos
FROM datamart_resiliencia.fact_evaluacion_clinica f
LEFT JOIN datamart_resiliencia.dim_tiempo d ON d.tiempo_key=f.tiempo_key
WHERE d.tiempo_key IS NULL
UNION ALL
SELECT N'fact_evaluacion_clinica.estudiante',COUNT_BIG(*)
FROM datamart_resiliencia.fact_evaluacion_clinica f
LEFT JOIN datamart_resiliencia.dim_estudiante d ON d.estudiante_key=f.estudiante_key
WHERE d.estudiante_key IS NULL
UNION ALL
SELECT N'fact_evaluacion_clinica.terapeuta',COUNT_BIG(*)
FROM datamart_resiliencia.fact_evaluacion_clinica f
LEFT JOIN datamart_resiliencia.dim_terapeuta d ON d.terapeuta_key=f.terapeuta_key
WHERE d.terapeuta_key IS NULL
UNION ALL
SELECT N'fact_evaluacion_clinica.sala',COUNT_BIG(*)
FROM datamart_resiliencia.fact_evaluacion_clinica f
LEFT JOIN datamart_resiliencia.dim_sala_terapia d ON d.sala_key=f.sala_key
WHERE d.sala_key IS NULL

UNION ALL
SELECT N'fact_sesion_terapia.tiempo',COUNT_BIG(*)
FROM datamart_resiliencia.fact_sesion_terapia f
LEFT JOIN datamart_resiliencia.dim_tiempo d ON d.tiempo_key=f.tiempo_key
WHERE d.tiempo_key IS NULL
UNION ALL
SELECT N'fact_sesion_terapia.estudiante',COUNT_BIG(*)
FROM datamart_resiliencia.fact_sesion_terapia f
LEFT JOIN datamart_resiliencia.dim_estudiante d ON d.estudiante_key=f.estudiante_key
WHERE d.estudiante_key IS NULL
UNION ALL
SELECT N'fact_sesion_terapia.terapeuta',COUNT_BIG(*)
FROM datamart_resiliencia.fact_sesion_terapia f
LEFT JOIN datamart_resiliencia.dim_terapeuta d ON d.terapeuta_key=f.terapeuta_key
WHERE d.terapeuta_key IS NULL
UNION ALL
SELECT N'fact_sesion_terapia.sala',COUNT_BIG(*)
FROM datamart_resiliencia.fact_sesion_terapia f
LEFT JOIN datamart_resiliencia.dim_sala_terapia d ON d.sala_key=f.sala_key
WHERE d.sala_key IS NULL

UNION ALL
SELECT N'fact_registro_habitos.tiempo',COUNT_BIG(*)
FROM datamart_resiliencia.fact_registro_habitos f
LEFT JOIN datamart_resiliencia.dim_tiempo d ON d.tiempo_key=f.tiempo_key
WHERE d.tiempo_key IS NULL
UNION ALL
SELECT N'fact_registro_habitos.estudiante',COUNT_BIG(*)
FROM datamart_resiliencia.fact_registro_habitos f
LEFT JOIN datamart_resiliencia.dim_estudiante d ON d.estudiante_key=f.estudiante_key
WHERE d.estudiante_key IS NULL
UNION ALL
SELECT N'fact_registro_habitos.habito',COUNT_BIG(*)
FROM datamart_resiliencia.fact_registro_habitos f
LEFT JOIN datamart_resiliencia.dim_habito d ON d.habito_key=f.habito_key
WHERE d.habito_key IS NULL
UNION ALL
SELECT N'fact_registro_habitos.intensidad',COUNT_BIG(*)
FROM datamart_resiliencia.fact_registro_habitos f
LEFT JOIN datamart_resiliencia.dim_intensidad d ON d.intensidad_key=f.intensidad_key
WHERE d.intensidad_key IS NULL

UNION ALL
SELECT N'fact_metas.tiempo',COUNT_BIG(*)
FROM datamart_resiliencia.fact_metas f
LEFT JOIN datamart_resiliencia.dim_tiempo d ON d.tiempo_key=f.tiempo_key
WHERE d.tiempo_key IS NULL
UNION ALL
SELECT N'fact_metas.estudiante',COUNT_BIG(*)
FROM datamart_resiliencia.fact_metas f
LEFT JOIN datamart_resiliencia.dim_estudiante d ON d.estudiante_key=f.estudiante_key
WHERE d.estudiante_key IS NULL
UNION ALL
SELECT N'fact_metas.categoria',COUNT_BIG(*)
FROM datamart_resiliencia.fact_metas f
LEFT JOIN datamart_resiliencia.dim_meta_categoria d ON d.meta_key=f.meta_key
WHERE d.meta_key IS NULL

UNION ALL
SELECT N'fact_red_apoyo.tiempo',COUNT_BIG(*)
FROM datamart_resiliencia.fact_red_apoyo f
LEFT JOIN datamart_resiliencia.dim_tiempo d ON d.tiempo_key=f.tiempo_key
WHERE d.tiempo_key IS NULL
UNION ALL
SELECT N'fact_red_apoyo.estudiante',COUNT_BIG(*)
FROM datamart_resiliencia.fact_red_apoyo f
LEFT JOIN datamart_resiliencia.dim_estudiante d ON d.estudiante_key=f.estudiante_key
WHERE d.estudiante_key IS NULL
UNION ALL
SELECT N'fact_red_apoyo.nivel',COUNT_BIG(*)
FROM datamart_resiliencia.fact_red_apoyo f
LEFT JOIN datamart_resiliencia.dim_red_apoyo d ON d.red_key=f.red_key
WHERE d.red_key IS NULL

UNION ALL
SELECT N'fact_evaluacion_resiliencia.tiempo',COUNT_BIG(*)
FROM datamart_resiliencia.fact_evaluacion_resiliencia f
LEFT JOIN datamart_resiliencia.dim_tiempo d ON d.tiempo_key=f.tiempo_key
WHERE d.tiempo_key IS NULL
UNION ALL
SELECT N'fact_evaluacion_resiliencia.estudiante',COUNT_BIG(*)
FROM datamart_resiliencia.fact_evaluacion_resiliencia f
LEFT JOIN datamart_resiliencia.dim_estudiante d ON d.estudiante_key=f.estudiante_key
WHERE d.estudiante_key IS NULL
UNION ALL
SELECT N'fact_evaluacion_resiliencia.instrumento',COUNT_BIG(*)
FROM datamart_resiliencia.fact_evaluacion_resiliencia f
LEFT JOIN datamart_resiliencia.dim_instrumento d ON d.instrumento_key=f.instrumento_key
WHERE d.instrumento_key IS NULL

UNION ALL
SELECT N'fact_crecimiento_postraumatico.tiempo',COUNT_BIG(*)
FROM datamart_resiliencia.fact_crecimiento_postraumatico f
LEFT JOIN datamart_resiliencia.dim_tiempo d ON d.tiempo_key=f.tiempo_key
WHERE d.tiempo_key IS NULL
UNION ALL
SELECT N'fact_crecimiento_postraumatico.estudiante',COUNT_BIG(*)
FROM datamart_resiliencia.fact_crecimiento_postraumatico f
LEFT JOIN datamart_resiliencia.dim_estudiante d ON d.estudiante_key=f.estudiante_key
WHERE d.estudiante_key IS NULL
UNION ALL
SELECT N'fact_crecimiento_postraumatico.instrumento',COUNT_BIG(*)
FROM datamart_resiliencia.fact_crecimiento_postraumatico f
LEFT JOIN datamart_resiliencia.dim_instrumento d ON d.instrumento_key=f.instrumento_key
WHERE d.instrumento_key IS NULL
ORDER BY relacion;
GO

/* 6. Duplicidad del grano: todas las consultas deben devolver cero filas.
   Las PK ya bloquean duplicados; estas consultas lo documentan como control de calidad. */
SELECT tiempo_key,estudiante_key,terapeuta_key,sala_key,id_evaluacion_oltp,COUNT_BIG(*) AS duplicados
FROM datamart_resiliencia.fact_evaluacion_clinica
GROUP BY tiempo_key,estudiante_key,terapeuta_key,sala_key,id_evaluacion_oltp
HAVING COUNT_BIG(*)>1;
GO

SELECT tiempo_key,estudiante_key,terapeuta_key,sala_key,id_sesion_oltp,COUNT_BIG(*) AS duplicados
FROM datamart_resiliencia.fact_sesion_terapia
GROUP BY tiempo_key,estudiante_key,terapeuta_key,sala_key,id_sesion_oltp
HAVING COUNT_BIG(*)>1;
GO

SELECT tiempo_key,estudiante_key,habito_key,intensidad_key,id_registro_oltp,COUNT_BIG(*) AS duplicados
FROM datamart_resiliencia.fact_registro_habitos
GROUP BY tiempo_key,estudiante_key,habito_key,intensidad_key,id_registro_oltp
HAVING COUNT_BIG(*)>1;
GO

SELECT tiempo_key,estudiante_key,meta_key,id_meta_diaria_oltp,COUNT_BIG(*) AS duplicados
FROM datamart_resiliencia.fact_metas
GROUP BY tiempo_key,estudiante_key,meta_key,id_meta_diaria_oltp
HAVING COUNT_BIG(*)>1;
GO

SELECT tiempo_key,estudiante_key,red_key,id_registro_oltp,COUNT_BIG(*) AS duplicados
FROM datamart_resiliencia.fact_red_apoyo
GROUP BY tiempo_key,estudiante_key,red_key,id_registro_oltp
HAVING COUNT_BIG(*)>1;
GO

SELECT tiempo_key,estudiante_key,instrumento_key,id_evaluacion_brs_oltp,COUNT_BIG(*) AS duplicados
FROM datamart_resiliencia.fact_evaluacion_resiliencia
GROUP BY tiempo_key,estudiante_key,instrumento_key,id_evaluacion_brs_oltp
HAVING COUNT_BIG(*)>1;
GO

SELECT tiempo_key,estudiante_key,instrumento_key,id_evaluacion_cpt_oltp,COUNT_BIG(*) AS duplicados
FROM datamart_resiliencia.fact_crecimiento_postraumatico
GROUP BY tiempo_key,estudiante_key,instrumento_key,id_evaluacion_cpt_oltp
HAVING COUNT_BIG(*)>1;
GO

/* 7. Calidad de BRS: aplicaciones publicadas deben tener seis respuestas, consentimiento y puntaje 1–5.
   Debe devolver cero filas. */
SELECT b.id_evaluacion_brs,b.estado_evaluacion,b.consentimiento_registrado,
       COUNT(d.id_respuesta) AS respuestas,b.puntaje_brs_promedio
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

/* 8. Calidad PTGI: aplicaciones publicadas deben tener 21 respuestas y total 0–105.
   Debe devolver cero filas. */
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

/* 9. Dominios y rangos de los hechos publicados. Todas deben devolver cero. */
SELECT id_evaluacion_oltp,pensamientos_intrusivos,periodo_referencia_dias
FROM datamart_resiliencia.fact_evaluacion_clinica
WHERE pensamientos_intrusivos<0 OR periodo_referencia_dias<=0;
GO

SELECT id_sesion_oltp,sesiones_realizadas
FROM datamart_resiliencia.fact_sesion_terapia
WHERE sesiones_realizadas<>1;
GO

SELECT id_registro_oltp,dias_registrados
FROM datamart_resiliencia.fact_registro_habitos
WHERE dias_registrados<>1;
GO

SELECT id_meta_diaria_oltp,metas_cumplidas,metas_pendientes
FROM datamart_resiliencia.fact_metas
WHERE metas_cumplidas<0 OR metas_pendientes<0;
GO

SELECT id_registro_oltp,interacciones_sociales
FROM datamart_resiliencia.fact_red_apoyo
WHERE interacciones_sociales<0;
GO

SELECT id_evaluacion_brs_oltp,puntaje_brs_promedio
FROM datamart_resiliencia.fact_evaluacion_resiliencia
WHERE puntaje_brs_promedio NOT BETWEEN 1 AND 5;
GO

SELECT id_evaluacion_cpt_oltp,puntaje_total_cpt
FROM datamart_resiliencia.fact_crecimiento_postraumatico
WHERE puntaje_total_cpt NOT BETWEEN 0 AND 105;
GO

/* 10. KPI y medida complementaria: vistas separadas por grano. */
SELECT * FROM datamart_resiliencia.v_kpi1_brs;
SELECT * FROM datamart_resiliencia.v_kpi2_intrusivos WHERE periodo_referencia_dias=7;
SELECT * FROM datamart_resiliencia.v_kpi3_metas;
SELECT * FROM datamart_resiliencia.v_kpi4_interacciones;
SELECT * FROM datamart_resiliencia.v_mo_ptg01;
GO

/* 11. Auditoría de ejecuciones ETL. */
SELECT TOP (20) *
FROM etl_resiliencia.ejecucion
ORDER BY id_ejecucion DESC;
GO


/* 12. Integridad de la nueva tabla de hábitos.
   Ambas consultas deben devolver cero filas. */
SELECT id_estudiante,fecha,id_habito,COUNT_BIG(*) AS duplicados
FROM oltp_resiliencia.registro_habito
GROUP BY id_estudiante,fecha,id_habito
HAVING COUNT_BIG(*)>1;
GO

/* 13. Agenda futura sintética.
   Se espera una cita próxima por estudiante sintético activo (200 en esta cohorte).
   sesiones_historicas_realizadas debe conservar las 2.400 sesiones previas. */
SELECT
    (SELECT COUNT_BIG(*)
     FROM oltp_resiliencia.sesion_terapia s
     INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
     WHERE e.codigo_universitario LIKE 'SYN-2026-%'
       AND e.activo=1
       AND s.estado=N'Programada'
       AND s.fecha_hora_inicio>SYSUTCDATETIME()) AS sesiones_futuras_programadas,
    (SELECT COUNT_BIG(DISTINCT s.id_estudiante)
     FROM oltp_resiliencia.sesion_terapia s
     INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
     WHERE e.codigo_universitario LIKE 'SYN-2026-%'
       AND e.activo=1
       AND s.estado=N'Programada'
       AND s.fecha_hora_inicio>SYSUTCDATETIME()) AS estudiantes_con_proxima_sesion,
    (SELECT COUNT_BIG(*)
     FROM oltp_resiliencia.estudiante e
     WHERE e.codigo_universitario LIKE 'SYN-2026-%'
       AND e.activo=1
       AND NOT EXISTS (
           SELECT 1
           FROM oltp_resiliencia.sesion_terapia s
           WHERE s.id_estudiante=e.id_estudiante
             AND s.estado=N'Programada'
             AND s.fecha_hora_inicio>SYSUTCDATETIME()
       )) AS estudiantes_sin_proxima_sesion,
    (SELECT COUNT_BIG(*)
     FROM oltp_resiliencia.sesion_terapia s
     INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
     WHERE e.codigo_universitario LIKE 'SYN-2026-%'
       AND s.estado=N'Realizada') AS sesiones_historicas_realizadas;
GO

/* Los solapamientos de sesiones Programada por estudiante, terapeuta o sala
   deben devolver cero filas. */
SELECT
    a.id_sesion AS sesion_a,
    b.id_sesion AS sesion_b,
    a.id_estudiante,
    a.id_terapeuta,
    a.id_sala
FROM oltp_resiliencia.sesion_terapia a
INNER JOIN oltp_resiliencia.sesion_terapia b
    ON a.id_sesion<b.id_sesion
   AND a.estado=N'Programada'
   AND b.estado=N'Programada'
   AND a.fecha_hora_inicio<ISNULL(b.fecha_hora_fin,DATEADD(MINUTE,50,b.fecha_hora_inicio))
   AND ISNULL(a.fecha_hora_fin,DATEADD(MINUTE,50,a.fecha_hora_inicio))>b.fecha_hora_inicio
   AND (
       a.id_estudiante=b.id_estudiante
       OR a.id_terapeuta=b.id_terapeuta
       OR a.id_sala=b.id_sala
   );
GO

PRINT N'006_validaciones.sql: validación integral terminada. Revisar conteos por hecho, anomalías vacías, cobertura de agenda y solapamientos.';
GO
