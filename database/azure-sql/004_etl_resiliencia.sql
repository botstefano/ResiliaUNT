USE ResiliaUNT_DB;
GO

/*
  RESILIAUNT — ETL OLTP -> DataMart
  Script: 004_etl_resiliencia.sql
  - Dimensiones conformadas mediante MERGE.
  - Dim_Estudiante con historial SCD tipo 2.
  - Recarga transaccional completa de los 7 hechos (adecuada para cohorte sintética).
  - Audita inicio, fin, estado, filas de origen/destino y error.
  Para Azure Data Factory: usar una actividad Stored Procedure que invoque
  etl_resiliencia.usp_cargar_datamart_resiliencia.
*/
SET NOCOUNT ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name=N'etl_resiliencia')
    EXEC(N'CREATE SCHEMA etl_resiliencia AUTHORIZATION dbo;');
GO

IF OBJECT_ID(N'etl_resiliencia.ejecucion',N'U') IS NULL
BEGIN
    CREATE TABLE etl_resiliencia.ejecucion (
        id_ejecucion       BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_etl_ejecucion PRIMARY KEY,
        fecha_inicio       DATETIME2(0) NOT NULL,
        fecha_fin          DATETIME2(0) NULL,
        estado             NVARCHAR(20) NOT NULL,
        filas_origen       BIGINT NOT NULL CONSTRAINT DF_etl_ejecucion_origen DEFAULT(0),
        filas_destino      BIGINT NOT NULL CONSTRAINT DF_etl_ejecucion_destino DEFAULT(0),
        filas_rechazadas   BIGINT NOT NULL CONSTRAINT DF_etl_ejecucion_rechazadas DEFAULT(0),
        version_proceso    NVARCHAR(40) NOT NULL,
        mensaje            NVARCHAR(2000) NULL,
        CONSTRAINT CK_etl_ejecucion_estado CHECK(estado IN (N'EJECUTANDO',N'OK',N'ERROR'))
    );
END;
GO

/* Recalcula BRS únicamente cuando existen 6 ítems únicos y consentimiento registrado.
   No marca la evaluación como Validada: esa aprobación corresponde al flujo profesional. */
CREATE OR ALTER PROCEDURE oltp_resiliencia.usp_recalcular_brs
    @id_evaluacion_brs BIGINT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @n INT, @promedio DECIMAL(4,2);

    SELECT
        @n = COUNT(*),
        @promedio = CAST(AVG(CAST(
            CASE WHEN numero_item IN (2,4,6)
                THEN 6-puntaje_original
                ELSE puntaje_original
            END AS DECIMAL(6,2)
        )) AS DECIMAL(4,2))
    FROM oltp_resiliencia.detalle_respuesta_brs
    WHERE id_evaluacion_brs=@id_evaluacion_brs;

    UPDATE e
    SET puntaje_brs_promedio =
            CASE WHEN @n=6 AND e.consentimiento_registrado=1 THEN @promedio ELSE NULL END,
        estado_evaluacion =
            CASE
                WHEN @n<>6 OR e.consentimiento_registrado=0 THEN N'Incompleta'
                WHEN e.estado_evaluacion=N'Validada' THEN N'Validada'
                ELSE N'Completa'
            END
    FROM oltp_resiliencia.evaluacion_resiliencia e
    WHERE e.id_evaluacion_brs=@id_evaluacion_brs;
END;
GO

/* Recalcula PTGI únicamente cuando existen 21 ítems únicos y consentimiento registrado.
   No calcula ni publica subescalas. */
CREATE OR ALTER PROCEDURE oltp_resiliencia.usp_recalcular_ptgi
    @id_evaluacion_cpt BIGINT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @n INT, @total INT;

    SELECT @n=COUNT(*), @total=SUM(puntaje)
    FROM oltp_resiliencia.detalle_respuesta_ptgi
    WHERE id_evaluacion_cpt=@id_evaluacion_cpt;

    UPDATE e
    SET puntaje_total_cpt =
            CASE WHEN @n=21 AND e.consentimiento_registrado=1 THEN CAST(@total AS SMALLINT) ELSE NULL END,
        estado_evaluacion =
            CASE
                WHEN @n<>21 OR e.consentimiento_registrado=0 THEN N'Incompleta'
                WHEN e.estado_evaluacion=N'Validada' THEN N'Validada'
                ELSE N'Completa'
            END
    FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico e
    WHERE e.id_evaluacion_cpt=@id_evaluacion_cpt;
END;
GO

CREATE OR ALTER PROCEDURE etl_resiliencia.usp_cargar_datamart_resiliencia
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @id_ejecucion BIGINT;
    DECLARE @filas_origen BIGINT = 0;
    DECLARE @filas_destino BIGINT = 0;

    INSERT INTO etl_resiliencia.ejecucion(fecha_inicio,estado,version_proceso)
    VALUES(SYSUTCDATETIME(),N'EJECUTANDO',N'1.0.0');
    SET @id_ejecucion = SCOPE_IDENTITY();

    BEGIN TRY
        BEGIN TRANSACTION;

        SELECT @filas_origen =
            (SELECT COUNT_BIG(*) FROM oltp_resiliencia.evaluacion_clinica) +
            (SELECT COUNT_BIG(*) FROM oltp_resiliencia.sesion_terapia WHERE estado=N'Realizada') +
            (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_diario) +
            (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_habito) +
            (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_meta_diaria) +
            (SELECT COUNT_BIG(*) FROM oltp_resiliencia.evaluacion_resiliencia) +
            (SELECT COUNT_BIG(*) FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico);

        /* Dim_Tiempo: fecha_key es atributo natural YYYYMMDD; tiempo_key es la sustituta. */
        ;WITH Fechas AS (
            SELECT fecha FROM oltp_resiliencia.evaluacion_clinica
            UNION
            SELECT CAST(fecha_hora_inicio AS DATE) FROM oltp_resiliencia.sesion_terapia
            UNION
            SELECT fecha FROM oltp_resiliencia.registro_diario
            UNION
            SELECT fecha FROM oltp_resiliencia.registro_habito
            UNION
            SELECT r.fecha
            FROM oltp_resiliencia.registro_meta_diaria m
            INNER JOIN oltp_resiliencia.registro_diario r ON r.id_registro=m.id_registro
            UNION
            SELECT fecha FROM oltp_resiliencia.evaluacion_resiliencia
            UNION
            SELECT fecha FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico
        )
        MERGE datamart_resiliencia.dim_tiempo AS T
        USING (
            SELECT fecha,
                   CONVERT(INT,CONVERT(CHAR(8),fecha,112)) AS fecha_key,
                   DAY(fecha) AS dia,
                   MONTH(fecha) AS mes,
                   DATEPART(QUARTER,fecha) AS trimestre,
                   YEAR(fecha) AS anio
            FROM Fechas
        ) AS S
        ON T.fecha=S.fecha
        WHEN MATCHED THEN UPDATE SET
            T.fecha_key=S.fecha_key,T.dia=S.dia,T.mes=S.mes,
            T.trimestre=S.trimestre,T.anio=S.anio
        WHEN NOT MATCHED THEN INSERT(fecha,fecha_key,dia,mes,trimestre,anio)
            VALUES(S.fecha,S.fecha_key,S.dia,S.mes,S.trimestre,S.anio);

        /* SCD tipo 2 de estudiante: la vigencia se evalúa por fecha del evento.
           Si cambia dentro del mismo día de inicio, se actualiza esa versión
           porque el informe define el intervalo con DATE, no DATETIME. */
        SELECT
            codigo_universitario,nombre,edad,genero,ciclo_academico,turno,
            CAST(fecha_actualizacion AS DATE) AS fecha_cambio
        INTO #stg_estudiante
        FROM oltp_resiliencia.estudiante
        WHERE activo=1;

        UPDATE D
        SET D.nombre=S.nombre,
            D.edad=S.edad,
            D.genero=S.genero,
            D.ciclo_academico=S.ciclo_academico,
            D.turno=S.turno
        FROM datamart_resiliencia.dim_estudiante D
        INNER JOIN #stg_estudiante S
            ON S.codigo_universitario=D.codigo_universitario
        WHERE D.es_actual=1
          AND S.fecha_cambio<=D.fecha_inicio_vigencia
          AND (
              ISNULL(D.nombre,N'')<>ISNULL(S.nombre,N'')
              OR ISNULL(D.edad,0)<>ISNULL(S.edad,0)
              OR ISNULL(D.genero,N'')<>ISNULL(S.genero,N'')
              OR ISNULL(D.ciclo_academico,0)<>ISNULL(S.ciclo_academico,0)
              OR ISNULL(D.turno,N'')<>ISNULL(S.turno,N'')
          );

        UPDATE D
        SET D.fecha_fin_vigencia=DATEADD(DAY,-1,S.fecha_cambio),
            D.es_actual=0
        FROM datamart_resiliencia.dim_estudiante D
        INNER JOIN #stg_estudiante S
            ON S.codigo_universitario=D.codigo_universitario
        WHERE D.es_actual=1
          AND S.fecha_cambio>D.fecha_inicio_vigencia
          AND (
              ISNULL(D.nombre,N'')<>ISNULL(S.nombre,N'')
              OR ISNULL(D.edad,0)<>ISNULL(S.edad,0)
              OR ISNULL(D.genero,N'')<>ISNULL(S.genero,N'')
              OR ISNULL(D.ciclo_academico,0)<>ISNULL(S.ciclo_academico,0)
              OR ISNULL(D.turno,N'')<>ISNULL(S.turno,N'')
          );

        INSERT INTO datamart_resiliencia.dim_estudiante
            (codigo_universitario,nombre,edad,genero,ciclo_academico,turno,
             fecha_inicio_vigencia,fecha_fin_vigencia,es_actual)
        SELECT
            S.codigo_universitario,S.nombre,S.edad,S.genero,S.ciclo_academico,S.turno,
            S.fecha_cambio,NULL,1
        FROM #stg_estudiante S
        WHERE NOT EXISTS (
            SELECT 1
            FROM datamart_resiliencia.dim_estudiante D
            WHERE D.codigo_universitario=S.codigo_universitario
              AND D.es_actual=1
        );

        /* Validar cobertura SCD2 antes de cargar hechos. Evita descartar eventos históricos
           por falta de una versión vigente de estudiante en la fecha del evento. */
        IF EXISTS (
            SELECT 1
            FROM (
                SELECT id_estudiante,fecha AS fecha_evento
                FROM oltp_resiliencia.evaluacion_clinica
                UNION ALL
                SELECT id_estudiante,CAST(fecha_hora_inicio AS DATE)
                FROM oltp_resiliencia.sesion_terapia
                UNION ALL
                SELECT id_estudiante,fecha
                FROM oltp_resiliencia.registro_diario
                UNION ALL
                SELECT id_estudiante,fecha
                FROM oltp_resiliencia.registro_habito
                UNION ALL
                SELECT id_estudiante,fecha
                FROM oltp_resiliencia.evaluacion_resiliencia
                UNION ALL
                SELECT id_estudiante,fecha
                FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico
            ) AS Eventos
            INNER JOIN oltp_resiliencia.estudiante oe
                ON oe.id_estudiante=Eventos.id_estudiante AND oe.activo=1
            WHERE NOT EXISTS (
                SELECT 1
                FROM datamart_resiliencia.dim_estudiante de
                WHERE de.codigo_universitario=oe.codigo_universitario
                  AND de.fecha_inicio_vigencia<=Eventos.fecha_evento
                  AND (de.fecha_fin_vigencia IS NULL OR Eventos.fecha_evento<=de.fecha_fin_vigencia)
            )
        )
            THROW 51020, 'ETL cancelado: existen eventos sin versión SCD2 de estudiante para su fecha.', 1;

        /* Dimensiones descriptivas por clave natural. */
        MERGE datamart_resiliencia.dim_terapeuta AS T
        USING (
            SELECT DISTINCT codigo_terapeuta,nombre,especialidad
            FROM oltp_resiliencia.terapeuta WHERE activo=1
        ) AS S
        ON T.codigo_terapeuta=S.codigo_terapeuta
        WHEN MATCHED THEN UPDATE SET T.nombre=S.nombre,T.especialidad=S.especialidad
        WHEN NOT MATCHED THEN INSERT(codigo_terapeuta,nombre,especialidad)
            VALUES(S.codigo_terapeuta,S.nombre,S.especialidad);

        MERGE datamart_resiliencia.dim_sala_terapia AS T
        USING (
            SELECT DISTINCT codigo_sala,nombre_sala,pabellon,modalidad
            FROM oltp_resiliencia.sala_terapia
        ) AS S
        ON T.codigo_sala=S.codigo_sala
        WHEN MATCHED THEN UPDATE SET
            T.nombre_sala=S.nombre_sala,T.pabellon=S.pabellon,T.modalidad=S.modalidad
        WHEN NOT MATCHED THEN INSERT(codigo_sala,nombre_sala,pabellon,modalidad)
            VALUES(S.codigo_sala,S.nombre_sala,S.pabellon,S.modalidad);

        MERGE datamart_resiliencia.dim_habito AS T
        USING (
            SELECT DISTINCT codigo_habito,nombre,categoria
            FROM oltp_resiliencia.habito WHERE activo=1
        ) AS S
        ON T.codigo_habito=S.codigo_habito
        WHEN MATCHED THEN UPDATE SET T.nombre=S.nombre,T.categoria=S.categoria
        WHEN NOT MATCHED THEN INSERT(codigo_habito,nombre,categoria)
            VALUES(S.codigo_habito,S.nombre,S.categoria);

        MERGE datamart_resiliencia.dim_intensidad AS T
        USING (SELECT nivel FROM (VALUES(N'Alta'),(N'Media'),(N'Baja')) V(nivel)) AS S
        ON T.nivel=S.nivel
        WHEN NOT MATCHED THEN INSERT(nivel) VALUES(S.nivel);

        MERGE datamart_resiliencia.dim_meta_categoria AS T
        USING (SELECT categoria FROM (VALUES(N'Salud'),(N'Social'),(N'Laboral')) V(categoria)) AS S
        ON T.categoria=S.categoria
        WHEN NOT MATCHED THEN INSERT(categoria) VALUES(S.categoria);

        MERGE datamart_resiliencia.dim_red_apoyo AS T
        USING (SELECT nivel FROM (VALUES(N'Alta'),(N'Media'),(N'Baja')) V(nivel)) AS S
        ON T.nivel=S.nivel
        WHEN NOT MATCHED THEN INSERT(nivel) VALUES(S.nivel);

        MERGE datamart_resiliencia.dim_instrumento AS T
        USING (
            SELECT DISTINCT codigo_instrumento,nombre,version_instrumento,
                numero_items,puntaje_minimo,puntaje_maximo,estado_validacion
            FROM oltp_resiliencia.instrumento_evaluacion
        ) AS S
        ON T.codigo_instrumento=S.codigo_instrumento
           AND T.version_instrumento=S.version_instrumento
        WHEN MATCHED THEN UPDATE SET
            T.nombre=S.nombre,T.numero_items=S.numero_items,
            T.puntaje_minimo=S.puntaje_minimo,T.puntaje_maximo=S.puntaje_maximo,
            T.estado_validacion=S.estado_validacion
        WHEN NOT MATCHED THEN INSERT
            (codigo_instrumento,nombre,version_instrumento,numero_items,
             puntaje_minimo,puntaje_maximo,estado_validacion)
        VALUES
            (S.codigo_instrumento,S.nombre,S.version_instrumento,S.numero_items,
             S.puntaje_minimo,S.puntaje_maximo,S.estado_validacion);

        /* Recarga completa del DataMart: estrategia prevista para cohorte sintética.
           La transacción evita publicar una carga parcial. */
        DELETE FROM datamart_resiliencia.fact_crecimiento_postraumatico;
        DELETE FROM datamart_resiliencia.fact_evaluacion_resiliencia;
        DELETE FROM datamart_resiliencia.fact_red_apoyo;
        DELETE FROM datamart_resiliencia.fact_metas;
        DELETE FROM datamart_resiliencia.fact_registro_habitos;
        DELETE FROM datamart_resiliencia.fact_sesion_terapia;
        DELETE FROM datamart_resiliencia.fact_evaluacion_clinica;

        INSERT INTO datamart_resiliencia.fact_evaluacion_clinica
            (tiempo_key,estudiante_key,terapeuta_key,sala_key,id_evaluacion_oltp,
             pensamientos_intrusivos,periodo_referencia_dias)
        SELECT
            dt.tiempo_key,de.estudiante_key,dte.terapeuta_key,ds.sala_key,
            e.id_evaluacion,e.pensamientos_intrusivos,e.periodo_referencia_dias
        FROM oltp_resiliencia.evaluacion_clinica e
        INNER JOIN datamart_resiliencia.dim_tiempo dt ON dt.fecha=e.fecha
        INNER JOIN oltp_resiliencia.estudiante oe ON oe.id_estudiante=e.id_estudiante
        INNER JOIN datamart_resiliencia.dim_estudiante de
            ON de.codigo_universitario=oe.codigo_universitario
           AND de.fecha_inicio_vigencia<=e.fecha
           AND (de.fecha_fin_vigencia IS NULL OR e.fecha<=de.fecha_fin_vigencia)
        INNER JOIN oltp_resiliencia.terapeuta ot ON ot.id_terapeuta=e.id_terapeuta
        INNER JOIN datamart_resiliencia.dim_terapeuta dte ON dte.codigo_terapeuta=ot.codigo_terapeuta
        INNER JOIN oltp_resiliencia.sala_terapia os ON os.id_sala=e.id_sala
        INNER JOIN datamart_resiliencia.dim_sala_terapia ds ON ds.codigo_sala=os.codigo_sala;

        INSERT INTO datamart_resiliencia.fact_sesion_terapia
            (tiempo_key,estudiante_key,terapeuta_key,sala_key,id_sesion_oltp,sesiones_realizadas)
        SELECT
            dt.tiempo_key,de.estudiante_key,dte.terapeuta_key,ds.sala_key,s.id_sesion,1
        FROM oltp_resiliencia.sesion_terapia s
        INNER JOIN datamart_resiliencia.dim_tiempo dt
            ON dt.fecha=CAST(s.fecha_hora_inicio AS DATE)
        INNER JOIN oltp_resiliencia.estudiante oe ON oe.id_estudiante=s.id_estudiante
        INNER JOIN datamart_resiliencia.dim_estudiante de
            ON de.codigo_universitario=oe.codigo_universitario
           AND de.fecha_inicio_vigencia<=CAST(s.fecha_hora_inicio AS DATE)
           AND (de.fecha_fin_vigencia IS NULL OR CAST(s.fecha_hora_inicio AS DATE)<=de.fecha_fin_vigencia)
        INNER JOIN oltp_resiliencia.terapeuta ot ON ot.id_terapeuta=s.id_terapeuta
        INNER JOIN datamart_resiliencia.dim_terapeuta dte ON dte.codigo_terapeuta=ot.codigo_terapeuta
        INNER JOIN oltp_resiliencia.sala_terapia os ON os.id_sala=s.id_sala
        INNER JOIN datamart_resiliencia.dim_sala_terapia ds ON ds.codigo_sala=os.codigo_sala
        WHERE s.estado=N'Realizada';

        INSERT INTO datamart_resiliencia.fact_registro_habitos
            (tiempo_key,estudiante_key,habito_key,intensidad_key,id_registro_oltp,dias_registrados)
        SELECT
            dt.tiempo_key,de.estudiante_key,dh.habito_key,di.intensidad_key,
            r.id_registro_habito,CONVERT(TINYINT,1)
        FROM oltp_resiliencia.registro_habito r
        INNER JOIN datamart_resiliencia.dim_tiempo dt ON dt.fecha=r.fecha
        INNER JOIN oltp_resiliencia.estudiante oe ON oe.id_estudiante=r.id_estudiante
        INNER JOIN datamart_resiliencia.dim_estudiante de
            ON de.codigo_universitario=oe.codigo_universitario
           AND de.fecha_inicio_vigencia<=r.fecha
           AND (de.fecha_fin_vigencia IS NULL OR r.fecha<=de.fecha_fin_vigencia)
        INNER JOIN oltp_resiliencia.habito h ON h.id_habito=r.id_habito
        INNER JOIN datamart_resiliencia.dim_habito dh ON dh.codigo_habito=h.codigo_habito
        INNER JOIN datamart_resiliencia.dim_intensidad di ON di.nivel=r.intensidad;

        INSERT INTO datamart_resiliencia.fact_metas
            (tiempo_key,estudiante_key,meta_key,id_meta_diaria_oltp,metas_cumplidas,metas_pendientes)
        SELECT
            dt.tiempo_key,de.estudiante_key,dm.meta_key,m.id_meta_diaria,
            m.metas_cumplidas,m.metas_pendientes
        FROM oltp_resiliencia.registro_meta_diaria m
        INNER JOIN oltp_resiliencia.registro_diario r ON r.id_registro=m.id_registro
        INNER JOIN datamart_resiliencia.dim_tiempo dt ON dt.fecha=r.fecha
        INNER JOIN oltp_resiliencia.estudiante oe ON oe.id_estudiante=r.id_estudiante
        INNER JOIN datamart_resiliencia.dim_estudiante de
            ON de.codigo_universitario=oe.codigo_universitario
           AND de.fecha_inicio_vigencia<=r.fecha
           AND (de.fecha_fin_vigencia IS NULL OR r.fecha<=de.fecha_fin_vigencia)
        INNER JOIN datamart_resiliencia.dim_meta_categoria dm ON dm.categoria=m.meta_categoria;

        INSERT INTO datamart_resiliencia.fact_red_apoyo
            (tiempo_key,estudiante_key,red_key,id_registro_oltp,interacciones_sociales)
        SELECT
            dt.tiempo_key,de.estudiante_key,dr.red_key,r.id_registro,r.interacciones_sociales
        FROM oltp_resiliencia.registro_diario r
        INNER JOIN datamart_resiliencia.dim_tiempo dt ON dt.fecha=r.fecha
        INNER JOIN oltp_resiliencia.estudiante oe ON oe.id_estudiante=r.id_estudiante
        INNER JOIN datamart_resiliencia.dim_estudiante de
            ON de.codigo_universitario=oe.codigo_universitario
           AND de.fecha_inicio_vigencia<=r.fecha
           AND (de.fecha_fin_vigencia IS NULL OR r.fecha<=de.fecha_fin_vigencia)
        INNER JOIN datamart_resiliencia.dim_red_apoyo dr ON dr.nivel=r.red_apoyo
        WHERE r.red_apoyo IS NOT NULL;

        INSERT INTO datamart_resiliencia.fact_evaluacion_resiliencia
            (tiempo_key,estudiante_key,instrumento_key,id_evaluacion_brs_oltp,puntaje_brs_promedio)
        SELECT
            dt.tiempo_key,de.estudiante_key,di.instrumento_key,b.id_evaluacion_brs,b.puntaje_brs_promedio
        FROM oltp_resiliencia.evaluacion_resiliencia b
        INNER JOIN datamart_resiliencia.dim_tiempo dt ON dt.fecha=b.fecha
        INNER JOIN oltp_resiliencia.estudiante oe ON oe.id_estudiante=b.id_estudiante
        INNER JOIN datamart_resiliencia.dim_estudiante de
            ON de.codigo_universitario=oe.codigo_universitario
           AND de.fecha_inicio_vigencia<=b.fecha
           AND (de.fecha_fin_vigencia IS NULL OR b.fecha<=de.fecha_fin_vigencia)
        INNER JOIN oltp_resiliencia.instrumento_evaluacion i ON i.id_instrumento=b.id_instrumento
        INNER JOIN datamart_resiliencia.dim_instrumento di
            ON di.codigo_instrumento=i.codigo_instrumento
           AND di.version_instrumento=i.version_instrumento
        WHERE b.consentimiento_registrado=1
          AND b.estado_evaluacion=N'Validada'
          AND b.puntaje_brs_promedio BETWEEN 1 AND 5
          AND (
              SELECT COUNT_BIG(*)
              FROM oltp_resiliencia.detalle_respuesta_brs x
              WHERE x.id_evaluacion_brs=b.id_evaluacion_brs
          )=6;

        INSERT INTO datamart_resiliencia.fact_crecimiento_postraumatico
            (tiempo_key,estudiante_key,instrumento_key,id_evaluacion_cpt_oltp,puntaje_total_cpt)
        SELECT
            dt.tiempo_key,de.estudiante_key,di.instrumento_key,c.id_evaluacion_cpt,c.puntaje_total_cpt
        FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico c
        INNER JOIN datamart_resiliencia.dim_tiempo dt ON dt.fecha=c.fecha
        INNER JOIN oltp_resiliencia.estudiante oe ON oe.id_estudiante=c.id_estudiante
        INNER JOIN datamart_resiliencia.dim_estudiante de
            ON de.codigo_universitario=oe.codigo_universitario
           AND de.fecha_inicio_vigencia<=c.fecha
           AND (de.fecha_fin_vigencia IS NULL OR c.fecha<=de.fecha_fin_vigencia)
        INNER JOIN oltp_resiliencia.instrumento_evaluacion i ON i.id_instrumento=c.id_instrumento
        INNER JOIN datamart_resiliencia.dim_instrumento di
            ON di.codigo_instrumento=i.codigo_instrumento
           AND di.version_instrumento=i.version_instrumento
        WHERE c.estado_evaluacion=N'Validada'
          AND c.consentimiento_registrado=1
          AND c.puntaje_total_cpt BETWEEN 0 AND 105
          AND (
              SELECT COUNT_BIG(*)
              FROM oltp_resiliencia.detalle_respuesta_ptgi x
              WHERE x.id_evaluacion_cpt=c.id_evaluacion_cpt
          )=21;

        SELECT @filas_destino =
            (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_evaluacion_clinica) +
            (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_sesion_terapia) +
            (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_registro_habitos) +
            (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_metas) +
            (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_red_apoyo) +
            (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_evaluacion_resiliencia) +
            (SELECT COUNT_BIG(*) FROM datamart_resiliencia.fact_crecimiento_postraumatico);

        UPDATE etl_resiliencia.ejecucion
        SET fecha_fin=SYSUTCDATETIME(),estado=N'OK',
            filas_origen=@filas_origen,filas_destino=@filas_destino,filas_rechazadas=0,
            mensaje=N'Carga completa transaccional; hechos reconstruidos según sus granos y filtros.'
        WHERE id_ejecucion=@id_ejecucion;

        COMMIT TRANSACTION;

        SELECT @id_ejecucion AS id_ejecucion,
               @filas_origen AS filas_origen,
               @filas_destino AS filas_destino,
               N'OK' AS estado;
    END TRY
    BEGIN CATCH
        IF XACT_STATE()<>0 ROLLBACK TRANSACTION;

        UPDATE etl_resiliencia.ejecucion
        SET fecha_fin=SYSUTCDATETIME(),estado=N'ERROR',
            filas_origen=@filas_origen,filas_destino=0,
            mensaje=LEFT(ERROR_MESSAGE(),2000)
        WHERE id_ejecucion=@id_ejecucion;

        THROW;
    END CATCH;
END;
GO

PRINT N'004_etl_resiliencia.sql: procedimientos de cálculo y carga ETL creados/verificados.';
GO
