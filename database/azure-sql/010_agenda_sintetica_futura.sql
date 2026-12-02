/*
  RESILIAUNT — Agenda sintética de próximas sesiones
  Script: 010_agenda_sintetica_futura.sql
  Ejecutar en ResiliaUNT_DB después de 009_reparacion_calidad_sinteticos.sql.

  Crea como máximo una próxima sesión Programada por estudiante sintético que
  todavía no tenga una cita futura. Conserva íntegro el historial existente.
  Las citas se distribuyen en días laborables, tres franjas horarias por terapeuta
  y tres salas, con 50 minutos de duración y horas almacenadas en UTC:
  14:00, 16:00 y 18:00 UTC = 09:00, 11:00 y 13:00 America/Lima.

  Es idempotente: una segunda ejecución no vuelve a insertar las citas creadas.
  Las sesiones Programada no se incorporan al hecho de sesiones realizadas del
  DataMart; por eso este script no ejecuta el ETL.
*/
USE ResiliaUNT_DB;
GO
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF OBJECT_ID(N'oltp_resiliencia.estudiante', N'U') IS NULL
    THROW 51200, 'Falta oltp_resiliencia.estudiante. Ejecute primero los scripts 001-009.', 1;
IF OBJECT_ID(N'oltp_resiliencia.terapeuta_estudiante', N'U') IS NULL
    THROW 51201, 'Falta oltp_resiliencia.terapeuta_estudiante. Ejecute 008_app_backend.sql.', 1;
IF OBJECT_ID(N'oltp_resiliencia.sesion_terapia', N'U') IS NULL
    THROW 51202, 'Falta oltp_resiliencia.sesion_terapia.', 1;

IF (SELECT COUNT_BIG(*) FROM oltp_resiliencia.estudiante
    WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo=1) <> 200
    THROW 51203, 'Se esperaban 200 estudiantes sintéticos activos.', 1;
IF (SELECT COUNT_BIG(*) FROM oltp_resiliencia.terapeuta
    WHERE codigo_terapeuta LIKE 'SYN-TER-%' AND activo=1) <> 3
    THROW 51204, 'Se esperaban 3 terapeutas sintéticos activos.', 1;
IF (SELECT COUNT_BIG(*) FROM oltp_resiliencia.sala_terapia
    WHERE codigo_sala LIKE 'SYN-SAL-%') <> 3
    THROW 51205, 'Se esperaban 3 salas sintéticas.', 1;
IF (SELECT COUNT_BIG(*) FROM oltp_resiliencia.terapeuta_estudiante a
    INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=a.id_estudiante
    WHERE e.codigo_universitario LIKE 'SYN-2026-%'
      AND e.activo=1 AND a.activo=1
      AND a.fecha_inicio<=CONVERT(DATE,DATEADD(HOUR,-5,SYSUTCDATETIME()))
      AND (a.fecha_fin IS NULL OR a.fecha_fin>=CONVERT(DATE,DATEADD(HOUR,-5,SYSUTCDATETIME())))
) <> 200
    THROW 51206, 'Se esperaban 200 asignaciones activas para la cohorte sintética.', 1;

DECLARE @AhoraUtc DATETIME2(0)=SYSUTCDATETIME();
DECLARE @HoyPeru DATE=CONVERT(DATE,DATEADD(HOUR,-5,@AhoraUtc));
DECLARE @PrimerDia DATE=DATEADD(DAY,1,@HoyPeru);
DECLARE @FilasInsertadas INT=0;

BEGIN TRY
    BEGIN TRANSACTION;

    /* Construye una agenda de trabajo en días laborables. */
    ;WITH Numeros AS (
        SELECT TOP (120)
            CONVERT(INT,ROW_NUMBER() OVER (ORDER BY (SELECT NULL)))-1 AS n
        FROM sys.all_objects a
        CROSS JOIN sys.all_objects b
    ),
    Fechas AS (
        SELECT DATEADD(DAY,n,@PrimerDia) AS fecha
        FROM Numeros
    ),
    DiasLaborales AS (
        SELECT
            fecha,
            CONVERT(INT,ROW_NUMBER() OVER (ORDER BY fecha))-1 AS dia_indice
        FROM Fechas
        WHERE ((DATEDIFF(DAY,CONVERT(DATE,'19000101',112),fecha)%7)+7)%7 < 5
    ),
    Terapeutas AS (
        SELECT
            id_terapeuta,
            CONVERT(INT,ROW_NUMBER() OVER (ORDER BY codigo_terapeuta)) AS terapeuta_indice
        FROM oltp_resiliencia.terapeuta
        WHERE codigo_terapeuta LIKE 'SYN-TER-%' AND activo=1
    ),
    EstudiantesSinCita AS (
        SELECT
            e.id_estudiante,
            a.id_terapeuta,
            t.terapeuta_indice,
            CONVERT(INT,ROW_NUMBER() OVER (
                PARTITION BY a.id_terapeuta
                ORDER BY e.codigo_universitario
            ))-1 AS posicion_terapeuta
        FROM oltp_resiliencia.estudiante e
        INNER JOIN oltp_resiliencia.terapeuta_estudiante a
            ON a.id_estudiante=e.id_estudiante
           AND a.activo=1
           AND a.fecha_inicio<=@HoyPeru
           AND (a.fecha_fin IS NULL OR a.fecha_fin>=@HoyPeru)
        INNER JOIN Terapeutas t ON t.id_terapeuta=a.id_terapeuta
        WHERE e.codigo_universitario LIKE 'SYN-2026-%'
          AND e.activo=1
          AND NOT EXISTS (
              SELECT 1
              FROM oltp_resiliencia.sesion_terapia existente
              WHERE existente.id_estudiante=e.id_estudiante
                AND existente.estado=N'Programada'
                AND existente.fecha_hora_inicio>@AhoraUtc
          )
    ),
    Salas AS (
        SELECT
            id_sala,
            CONVERT(INT,ROW_NUMBER() OVER (ORDER BY codigo_sala)) AS sala_indice,
            CONVERT(INT,COUNT(*) OVER ()) AS total_salas
        FROM oltp_resiliencia.sala_terapia
        WHERE codigo_sala LIKE 'SYN-SAL-%'
    ),
    Agenda AS (
        SELECT
            e.id_estudiante,
            e.id_terapeuta,
            s.id_sala,
            DATEADD(
                HOUR,
                14 + ((e.posicion_terapeuta%3)*2),
                CONVERT(DATETIME2(0),d.fecha)
            ) AS fecha_hora_inicio
        FROM EstudiantesSinCita e
        INNER JOIN DiasLaborales d
            ON d.dia_indice=(e.posicion_terapeuta/3)
        INNER JOIN Salas s
            ON s.sala_indice=((e.terapeuta_indice-1+(e.posicion_terapeuta%3))%s.total_salas)+1
    )
    SELECT
        id_estudiante,
        id_terapeuta,
        id_sala,
        fecha_hora_inicio,
        DATEADD(MINUTE,50,fecha_hora_inicio) AS fecha_hora_fin
    INTO #AgendaProgramada
    FROM Agenda;

    /* No se insertan sesiones que se crucen con una reserva ya existente. */
    IF EXISTS (
        SELECT 1
        FROM #AgendaProgramada nueva
        INNER JOIN oltp_resiliencia.sesion_terapia existente
            ON existente.estado=N'Programada'
           AND existente.fecha_hora_inicio<nueva.fecha_hora_fin
           AND ISNULL(
                existente.fecha_hora_fin,
                DATEADD(MINUTE,50,existente.fecha_hora_inicio)
           )>nueva.fecha_hora_inicio
           AND (
                existente.id_estudiante=nueva.id_estudiante
                OR existente.id_terapeuta=nueva.id_terapeuta
                OR existente.id_sala=nueva.id_sala
           )
    )
        THROW 51207, 'La agenda propuesta se cruza con una sesión ya programada. No se insertó ninguna cita.', 1;

    INSERT INTO oltp_resiliencia.sesion_terapia
        (id_estudiante,id_terapeuta,id_sala,fecha_hora_inicio,fecha_hora_fin,estado,observacion_operativa)
    SELECT
        id_estudiante,
        id_terapeuta,
        id_sala,
        fecha_hora_inicio,
        fecha_hora_fin,
        N'Programada',
        N'Cita futura sintética para pruebas de agenda'
    FROM #AgendaProgramada;

    SET @FilasInsertadas=@@ROWCOUNT;

    /* Verifica que ningún estudiante sintético quede sin una cita futura. */
    IF EXISTS (
        SELECT 1
        FROM oltp_resiliencia.estudiante e
        INNER JOIN oltp_resiliencia.terapeuta_estudiante a
            ON a.id_estudiante=e.id_estudiante AND a.activo=1
            AND a.fecha_inicio<=@HoyPeru
            AND (a.fecha_fin IS NULL OR a.fecha_fin>=@HoyPeru)
        WHERE e.codigo_universitario LIKE 'SYN-2026-%'
          AND e.activo=1
          AND NOT EXISTS (
              SELECT 1
              FROM oltp_resiliencia.sesion_terapia s
              WHERE s.id_estudiante=e.id_estudiante
                AND s.estado=N'Programada'
                AND s.fecha_hora_inicio>@AhoraUtc
          )
    )
        THROW 51208, 'Al menos un estudiante sintético continúa sin una próxima sesión.', 1;

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
GO

SELECT
    @FilasInsertadas AS sesiones_nuevas_insertadas,
    (
        SELECT COUNT_BIG(*)
        FROM oltp_resiliencia.sesion_terapia s
        INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
        WHERE e.codigo_universitario LIKE 'SYN-2026-%'
          AND s.estado=N'Programada'
          AND s.fecha_hora_inicio>SYSUTCDATETIME()
    ) AS sesiones_futuras_programadas,
    (
        SELECT COUNT_BIG(DISTINCT s.id_estudiante)
        FROM oltp_resiliencia.sesion_terapia s
        INNER JOIN oltp_resiliencia.estudiante e ON e.id_estudiante=s.id_estudiante
        WHERE e.codigo_universitario LIKE 'SYN-2026-%'
          AND s.estado=N'Programada'
          AND s.fecha_hora_inicio>SYSUTCDATETIME()
    ) AS estudiantes_con_proxima_sesion;
GO

PRINT N'010_agenda_sintetica_futura.sql: agenda futura sintética lista. El DataMart no se refresca porque solo contabiliza sesiones realizadas.';
GO
