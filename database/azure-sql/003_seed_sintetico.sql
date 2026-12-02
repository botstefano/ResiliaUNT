/*
  RESILIAUNT — GENERADOR DE DATOS 100 % SINTÉTICOS
  Script: 003_seed_sintetico.sql
  Cohorte: 200 estudiantes, 3 terapeutas, 3 salas, 3 hábitos.
  Ventana: últimos 12 meses completos.
  IMPORTANTE: no son datos reales, respuestas clínicas reales ni consentimiento real.
  No usar este generador en una instalación productiva ni cargar estos datos como evidencia clínica.
  Las credenciales bcrypt se crean posteriormente desde el backend; este script NO crea contraseñas.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF OBJECT_ID(N'oltp_resiliencia.estudiante', N'U') IS NULL
    THROW 51000, 'Ejecute primero 001_oltp.sql.', 1;
IF OBJECT_ID(N'oltp_resiliencia.instrumento_evaluacion', N'U') IS NULL
    THROW 51001, 'Falta el catálogo de instrumentos.', 1;
GO

BEGIN TRY
    BEGIN TRANSACTION;

    IF EXISTS (
        SELECT 1 FROM oltp_resiliencia.estudiante
        WHERE codigo_universitario = 'SYN-2026-001'
    )
    BEGIN
        PRINT N'El conjunto sintético ya existe. No se insertaron duplicados.';
        COMMIT TRANSACTION;
        RETURN;
    END;

    DECLARE @MesFin DATE =
        DATEADD(MONTH, -1, DATEFROMPARTS(YEAR(GETDATE()), MONTH(GETDATE()), 1));
    DECLARE @MesInicio DATE = DATEADD(MONTH, -11, @MesFin);

    /*
      Los índices se asignan por número de estudiante, no mediante subconsultas
      TOP (1) sin correlación. Así cada perfil obtiene una combinación estable
      y variada de nombres y apellidos en todas las ejecuciones.
    */
    DECLARE @Nombres TABLE (nombre_id INT IDENTITY(1,1) PRIMARY KEY, nombre NVARCHAR(40) NOT NULL);
    DECLARE @Apellidos TABLE (apellido_id INT IDENTITY(1,1) PRIMARY KEY, apellido NVARCHAR(50) NOT NULL);

    INSERT INTO @Nombres(nombre) VALUES
        (N'Ana'),(N'María'),(N'Lucía'),(N'Valeria'),(N'Carlos'),(N'Juan'),
        (N'Pedro'),(N'Diego'),(N'Andrés'),(N'Rosa'),(N'Sofía'),(N'Camila'),
        (N'Gabriela'),(N'Luis'),(N'Javier'),(N'Paola'),(N'Andrea'),(N'Miguel');

    INSERT INTO @Apellidos(apellido) VALUES
        (N'García'),(N'Rodríguez'),(N'Mendoza'),(N'Flores'),(N'Pérez'),
        (N'Torres'),(N'Ramírez'),(N'Vargas'),(N'Rojas'),(N'Castillo'),
        (N'Ruiz'),(N'Morales'),(N'Vásquez'),(N'Chávez'),(N'Fernández');

    DECLARE @CantidadNombres INT = (SELECT COUNT(*) FROM @Nombres);
    DECLARE @CantidadApellidos INT = (SELECT COUNT(*) FROM @Apellidos);

    /* Catálogos sintéticos */
    INSERT INTO oltp_resiliencia.terapeuta
        (codigo_terapeuta,nombre,especialidad,colegiatura,email,activo)
    SELECT v.codigo,v.nombre,v.especialidad,v.colegiatura,v.email,1
    FROM (VALUES
        ('SYN-TER-001',N'Dra. Ana Torres',N'Psicología clínica','SYN-COL-001',N'ana.torres@demo.invalid'),
        ('SYN-TER-002',N'Dr. Carlos Ruiz',N'Psicología educativa','SYN-COL-002',N'carlos.ruiz@demo.invalid'),
        ('SYN-TER-003',N'Dra. Sofía Méndez',N'Acompañamiento psicológico','SYN-COL-003',N'sofia.mendez@demo.invalid')
    ) AS v(codigo,nombre,especialidad,colegiatura,email)
    WHERE NOT EXISTS (
        SELECT 1 FROM oltp_resiliencia.terapeuta t WHERE t.codigo_terapeuta=v.codigo
    );

    INSERT INTO oltp_resiliencia.sala_terapia
        (codigo_sala,nombre_sala,pabellon,modalidad,capacidad)
    SELECT v.codigo,v.nombre,v.pabellon,v.modalidad,v.capacidad
    FROM (VALUES
        ('SYN-SAL-001',N'Sala 1 Individual',N'Pabellón de Terapia',N'Individual',1),
        ('SYN-SAL-002',N'Sala 2 Grupal',N'Pabellón de Terapia',N'Grupal',12),
        ('SYN-SAL-003',N'Sala 3 Virtual',N'Atención remota',N'Virtual',1)
    ) AS v(codigo,nombre,pabellon,modalidad,capacidad)
    WHERE NOT EXISTS (
        SELECT 1 FROM oltp_resiliencia.sala_terapia s WHERE s.codigo_sala=v.codigo
    );

    INSERT INTO oltp_resiliencia.habito(codigo_habito,nombre,categoria,activo)
    SELECT v.codigo,v.nombre,v.categoria,1
    FROM (VALUES
        ('SYN-HAB-001',N'Meditación',N'Mental'),
        ('SYN-HAB-002',N'Ejercicio',N'Físico'),
        ('SYN-HAB-003',N'Red de apoyo',N'Social')
    ) AS v(codigo,nombre,categoria)
    WHERE NOT EXISTS (
        SELECT 1 FROM oltp_resiliencia.habito h WHERE h.codigo_habito=v.codigo
    );

    /* 200 estudiantes con nombres plausibles ficticios y correos no enroutables (.invalid). */
    ;WITH Numeros AS (
        SELECT TOP (200)
            ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS n
        FROM sys.all_objects a
        CROSS JOIN sys.all_objects b
    )
    INSERT INTO oltp_resiliencia.estudiante
        (codigo_universitario,nombre,edad,genero,ciclo_academico,turno,tipo_trauma,email,fecha_actualizacion,activo)
    SELECT
        CONCAT('SYN-2026-',RIGHT(CONCAT('000',n.n),3)),
        CONCAT(nm.nombre,N' ',ap1.apellido,N' ',ap2.apellido),
        18 + ABS(CHECKSUM(NEWID()) % 11),
        CASE ABS(CHECKSUM(NEWID()) % 3)
            WHEN 0 THEN N'Femenino'
            WHEN 1 THEN N'Masculino'
            ELSE N'Prefiero no indicar'
        END,
        1 + ABS(CHECKSUM(NEWID()) % 10),
        CASE ABS(CHECKSUM(NEWID()) % 3)
            WHEN 0 THEN N'Mañana'
            WHEN 1 THEN N'Tarde'
            ELSE N'Noche'
        END,
        CASE ABS(CHECKSUM(NEWID()) % 4)
            WHEN 0 THEN N'Estrés académico (sintético)'
            WHEN 1 THEN N'Pérdida familiar (sintético)'
            WHEN 2 THEN N'Accidente (sintético)'
            ELSE N'Experiencia desafiante (sintético)'
        END,
        CONCAT('SYN-2026-',RIGHT(CONCAT('000',n.n),3),'@demo.invalid'),
        @MesInicio,
        1
    FROM Numeros n
    INNER JOIN @Nombres nm
        ON nm.nombre_id = ((n.n - 1) % @CantidadNombres) + 1
    INNER JOIN @Apellidos ap1
        ON ap1.apellido_id = (((n.n - 1) / @CantidadNombres) % @CantidadApellidos) + 1
    INNER JOIN @Apellidos ap2
        ON ap2.apellido_id = ((n.n * 7 - 1) % @CantidadApellidos) + 1;

    /* Instrumentos identificados como sintéticos para impedir confusión con versiones aprobadas. */
    DECLARE @IdBRS INT = (
        SELECT id_instrumento FROM oltp_resiliencia.instrumento_evaluacion
        WHERE codigo_instrumento='BRS-6' AND version_instrumento='SYNTHETIC-TEST-ONLY'
    );
    DECLARE @IdPTGI INT = (
        SELECT id_instrumento FROM oltp_resiliencia.instrumento_evaluacion
        WHERE codigo_instrumento='PTGI-21' AND version_instrumento='SYNTHETIC-TEST-ONLY'
    );

    IF @IdBRS IS NULL OR @IdPTGI IS NULL
        THROW 51002, 'No se encontraron los instrumentos sintéticos. Revise 001_oltp.sql.', 1;

    /* 12 meses completos: una evaluación clínica por estudiante y mes.
       Cada evaluación queda vinculada al terapeuta asignado al estudiante. */
    ;WITH Meses AS (
        SELECT
            DATEADD(MONTH,n.numero-1,@MesInicio) AS mes,
            n.numero AS mes_numero
        FROM (
            SELECT TOP (12) ROW_NUMBER() OVER (ORDER BY object_id) AS numero
            FROM sys.all_objects
            ORDER BY object_id
        ) n
    ),
    Terapeutas AS (
        SELECT
            id_terapeuta,
            ROW_NUMBER() OVER (ORDER BY id_terapeuta) AS numero,
            COUNT(*) OVER () AS total
        FROM oltp_resiliencia.terapeuta
        WHERE codigo_terapeuta LIKE 'SYN-TER-%' AND activo=1
    ),
    Salas AS (
        SELECT
            id_sala,
            ROW_NUMBER() OVER (ORDER BY id_sala) AS numero,
            COUNT(*) OVER () AS total
        FROM oltp_resiliencia.sala_terapia
        WHERE codigo_sala LIKE 'SYN-SAL-%'
    ),
    Estudiantes AS (
        SELECT
            id_estudiante,
            ROW_NUMBER() OVER (ORDER BY codigo_universitario) AS numero
        FROM oltp_resiliencia.estudiante
        WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo=1
    )
    INSERT INTO oltp_resiliencia.evaluacion_clinica
        (id_estudiante,id_terapeuta,id_sala,fecha,pensamientos_intrusivos,periodo_referencia_dias)
    SELECT
        e.id_estudiante,
        t.id_terapeuta,
        s.id_sala,
        DATEADD(DAY,14,m.mes),
        CAST((ABS(CHECKSUM(NEWID())) % 801) / 100.0 AS DECIMAL(6,2)),
        7
    FROM Estudiantes e
    CROSS JOIN Meses m
    INNER JOIN Terapeutas t ON t.numero=((e.numero-1)%t.total)+1
    INNER JOIN Salas s ON s.numero=((e.numero+m.mes_numero-2)%s.total)+1;

    /* Una sesión realizada por estudiante y mes. DATETIME2 se almacena en UTC:
       14:00Z equivale a las 09:00 en America/Lima. El terapeuta corresponde
       a la asignación profesional del estudiante. */
    ;WITH Meses AS (
        SELECT
            DATEADD(MONTH,n.numero-1,@MesInicio) AS mes,
            n.numero AS mes_numero
        FROM (
            SELECT TOP (12) ROW_NUMBER() OVER (ORDER BY object_id) AS numero
            FROM sys.all_objects
            ORDER BY object_id
        ) n
    ),
    Terapeutas AS (
        SELECT
            id_terapeuta,
            ROW_NUMBER() OVER (ORDER BY id_terapeuta) AS numero,
            COUNT(*) OVER () AS total
        FROM oltp_resiliencia.terapeuta
        WHERE codigo_terapeuta LIKE 'SYN-TER-%' AND activo=1
    ),
    Salas AS (
        SELECT
            id_sala,
            ROW_NUMBER() OVER (ORDER BY id_sala) AS numero,
            COUNT(*) OVER () AS total
        FROM oltp_resiliencia.sala_terapia
        WHERE codigo_sala LIKE 'SYN-SAL-%'
    ),
    Estudiantes AS (
        SELECT
            id_estudiante,
            ROW_NUMBER() OVER (ORDER BY codigo_universitario) AS numero
        FROM oltp_resiliencia.estudiante
        WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo=1
    )
    INSERT INTO oltp_resiliencia.sesion_terapia
        (id_estudiante,id_terapeuta,id_sala,fecha_hora_inicio,fecha_hora_fin,estado,observacion_operativa)
    SELECT
        e.id_estudiante,
        t.id_terapeuta,
        s.id_sala,
        DATEADD(HOUR,14,CAST(DATEADD(DAY,20,m.mes) AS DATETIME2(0))),
        DATEADD(MINUTE,50,DATEADD(HOUR,14,CAST(DATEADD(DAY,20,m.mes) AS DATETIME2(0)))),
        N'Realizada',
        N'Registro sintético para pruebas del sistema'
    FROM Estudiantes e
    CROSS JOIN Meses m
    INNER JOIN Terapeutas t ON t.numero=((e.numero-1)%t.total)+1
    INNER JOIN Salas s ON s.numero=((e.numero+m.mes_numero-2)%s.total)+1;

    /* Entre 5 y 15 registros diarios por estudiante/mes.
       Cada fila representa un hábito por estudiante y fecha (dias_registrados = 1). */
    CREATE TABLE #RegistrosSeed (
        id_registro BIGINT NOT NULL,
        id_estudiante INT NOT NULL,
        fecha DATE NOT NULL
    );

    CREATE TABLE #EstudianteMes (
        id_estudiante INT NOT NULL,
        mes DATE NOT NULL,
        cantidad TINYINT NOT NULL,
        PRIMARY KEY(id_estudiante,mes)
    );

    ;WITH Meses AS (
        SELECT TOP (12)
            DATEADD(MONTH, CONVERT(INT,ROW_NUMBER() OVER (ORDER BY (SELECT NULL)))-1, @MesInicio) AS mes
        FROM sys.all_objects
    )
    INSERT INTO #EstudianteMes(id_estudiante,mes,cantidad)
    SELECT e.id_estudiante,m.mes,5 + ABS(CHECKSUM(NEWID()) % 11)
    FROM oltp_resiliencia.estudiante e
    CROSS JOIN Meses m
    WHERE e.codigo_universitario LIKE 'SYN-2026-%';

    ;WITH Dias AS (
        SELECT DATEADD(DAY, n.n, @MesInicio) AS fecha
        FROM (
            SELECT TOP (DATEDIFF(DAY,@MesInicio,DATEADD(MONTH,12,@MesInicio)))
                CONVERT(INT,ROW_NUMBER() OVER (ORDER BY (SELECT NULL)))-1 AS n
            FROM sys.all_objects a
            CROSS JOIN sys.all_objects b
        ) n
    ),
    Candidatos AS (
        SELECT
            em.id_estudiante,
            em.mes,
            em.cantidad,
            d.fecha,
            ROW_NUMBER() OVER (
                PARTITION BY em.id_estudiante,em.mes
                ORDER BY NEWID()
            ) AS rn
        FROM #EstudianteMes em
        INNER JOIN Dias d
            ON d.fecha >= em.mes
           AND d.fecha < DATEADD(MONTH,1,em.mes)
    ),
    RegistrosSeleccionados AS (
        SELECT
            c.id_estudiante,
            c.fecha,
            ROW_NUMBER() OVER (ORDER BY c.id_estudiante,c.fecha) AS registro_orden
        FROM Candidatos c
        WHERE c.rn <= c.cantidad
    ),
    HabitosNumerados AS (
        SELECT
            h.id_habito,
            ROW_NUMBER() OVER (ORDER BY h.codigo_habito) AS habito_orden,
            COUNT(*) OVER () AS total_habitos
        FROM oltp_resiliencia.habito h
        WHERE h.codigo_habito LIKE 'SYN-HAB-%' AND h.activo=1
    )
    INSERT INTO oltp_resiliencia.registro_diario
        (id_estudiante,fecha,id_habito,intensidad,red_apoyo,dias_registrados,interacciones_sociales)
    OUTPUT inserted.id_registro,inserted.id_estudiante,inserted.fecha
        INTO #RegistrosSeed(id_registro,id_estudiante,fecha)
    SELECT
        r.id_estudiante,
        r.fecha,
        h.id_habito,
        CASE ABS(CHECKSUM(NEWID()) % 3)
            WHEN 0 THEN N'Alta'
            WHEN 1 THEN N'Media'
            ELSE N'Baja'
        END,
        CASE ABS(CHECKSUM(NEWID()) % 3)
            WHEN 0 THEN N'Alta'
            WHEN 1 THEN N'Media'
            ELSE N'Baja'
        END,
        1,
        ABS(CONVERT(BIGINT,CHECKSUM(NEWID())) % 9)
    FROM RegistrosSeleccionados r
    INNER JOIN HabitosNumerados h
        ON h.habito_orden = ((r.registro_orden - 1) % h.total_habitos) + 1;

    /* Una categoría de meta por cada registro diario; conteos no negativos. */
    INSERT INTO oltp_resiliencia.registro_meta_diaria
        (id_registro,meta_categoria,metas_cumplidas,metas_pendientes)
    SELECT
        r.id_registro,
        CASE ABS(CHECKSUM(NEWID()) % 3)
            WHEN 0 THEN N'Salud'
            WHEN 1 THEN N'Social'
            ELSE N'Laboral'
        END,
        ABS(CHECKSUM(NEWID()) % 4),
        ABS(CHECKSUM(NEWID()) % 3)
    FROM #RegistrosSeed r;

    /* BRS sintéticas trimestrales para todos los estudiantes.
       consentimiento_registrado=1 solo simula el flujo del entorno ficticio; no representa consentimiento real. */
    CREATE TABLE #BRSSeed (
        id_evaluacion_brs BIGINT NOT NULL,
        id_estudiante INT NOT NULL,
        fecha DATE NOT NULL
    );

    ;WITH Periodos AS (
        SELECT v.q, DATEADD(MONTH, v.q*3, @MesInicio) AS fecha
        FROM (VALUES (0),(1),(2),(3)) v(q)
    )
    INSERT INTO oltp_resiliencia.evaluacion_resiliencia
        (id_estudiante,id_instrumento,fecha,consentimiento_registrado,estado_evaluacion,puntaje_brs_promedio)
    OUTPUT inserted.id_evaluacion_brs,inserted.id_estudiante,inserted.fecha
        INTO #BRSSeed(id_evaluacion_brs,id_estudiante,fecha)
    SELECT e.id_estudiante,@IdBRS,p.fecha,1,N'Completa',NULL
    FROM oltp_resiliencia.estudiante e
    CROSS JOIN Periodos p
    WHERE e.codigo_universitario LIKE 'SYN-2026-%';

    INSERT INTO oltp_resiliencia.detalle_respuesta_brs
        (id_evaluacion_brs,numero_item,puntaje_original)
    SELECT
        b.id_evaluacion_brs,
        i.numero_item,
        1 + ABS(CHECKSUM(CONCAT('SYN-BRS-',b.id_evaluacion_brs,'-',i.numero_item)) % 5)
    FROM #BRSSeed b
    CROSS JOIN (VALUES (1),(2),(3),(4),(5),(6)) i(numero_item);

    ;WITH Puntajes AS (
        SELECT
            id_evaluacion_brs,
            AVG(CAST(
                CASE WHEN numero_item IN (2,4,6)
                    THEN 6-puntaje_original
                    ELSE puntaje_original
                END AS DECIMAL(6,2)
            )) AS promedio,
            COUNT(*) AS n
        FROM oltp_resiliencia.detalle_respuesta_brs
        WHERE id_evaluacion_brs IN (SELECT id_evaluacion_brs FROM #BRSSeed)
        GROUP BY id_evaluacion_brs
    )
    UPDATE e
    SET puntaje_brs_promedio = CAST(p.promedio AS DECIMAL(4,2)),
        estado_evaluacion = CASE WHEN p.n=6 THEN N'Validada' ELSE N'Incompleta' END
    FROM oltp_resiliencia.evaluacion_resiliencia e
    INNER JOIN Puntajes p ON p.id_evaluacion_brs=e.id_evaluacion_brs;

    /* PTGI sintética en una cohorte de prueba. Las aplicaciones siguen separadas de BRS. */
    CREATE TABLE #PTGISeed (
        id_evaluacion_cpt BIGINT NOT NULL,
        id_estudiante INT NOT NULL
    );

    INSERT INTO oltp_resiliencia.evaluacion_crecimiento_postraumatico
        (id_estudiante,id_terapeuta,id_instrumento,fecha,fecha_evento_referido,
         consentimiento_registrado,puntaje_total_cpt,estado_evaluacion)
    OUTPUT inserted.id_evaluacion_cpt,inserted.id_estudiante
        INTO #PTGISeed(id_evaluacion_cpt,id_estudiante)
    SELECT
        e.id_estudiante,
        t.id_terapeuta,
        @IdPTGI,
        DATEADD(DAY,10,DATEADD(MONTH,6,@MesInicio)),
        DATEADD(MONTH,-2,DATEADD(DAY,10,DATEADD(MONTH,6,@MesInicio))),
        1,
        NULL,
        N'Completa'
    FROM oltp_resiliencia.estudiante e
    INNER JOIN (
        SELECT
            id_estudiante,
            ROW_NUMBER() OVER (ORDER BY codigo_universitario) AS numero
        FROM oltp_resiliencia.estudiante
        WHERE codigo_universitario LIKE 'SYN-2026-%' AND activo=1
    ) orden ON orden.id_estudiante=e.id_estudiante
    INNER JOIN (
        SELECT
            id_terapeuta,
            ROW_NUMBER() OVER (ORDER BY id_terapeuta) AS numero,
            COUNT(*) OVER () AS total
        FROM oltp_resiliencia.terapeuta
        WHERE codigo_terapeuta LIKE 'SYN-TER-%' AND activo=1
    ) t ON t.numero=((orden.numero-1)%t.total)+1
    WHERE e.codigo_universitario LIKE 'SYN-2026-%'
      AND RIGHT(e.codigo_universitario,1) IN ('1','2','3');

    INSERT INTO oltp_resiliencia.detalle_respuesta_ptgi
        (id_evaluacion_cpt,numero_item,puntaje)
    SELECT
        p.id_evaluacion_cpt,
        i.numero_item,
        ABS(CHECKSUM(CONCAT('SYN-PTGI-',p.id_evaluacion_cpt,'-',i.numero_item)) % 6)
    FROM #PTGISeed p
    CROSS JOIN (
        SELECT TOP (21) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS numero_item
        FROM sys.all_objects
    ) i;

    ;WITH Totales AS (
        SELECT id_evaluacion_cpt,SUM(puntaje) AS total,COUNT(*) AS n
        FROM oltp_resiliencia.detalle_respuesta_ptgi
        WHERE id_evaluacion_cpt IN (SELECT id_evaluacion_cpt FROM #PTGISeed)
        GROUP BY id_evaluacion_cpt
    )
    UPDATE e
    SET puntaje_total_cpt=CAST(t.total AS SMALLINT),
        estado_evaluacion=CASE WHEN t.n=21 THEN N'Validada' ELSE N'Incompleta' END
    FROM oltp_resiliencia.evaluacion_crecimiento_postraumatico e
    INNER JOIN Totales t ON t.id_evaluacion_cpt=e.id_evaluacion_cpt;

    /* Controles del generador: cohorte y frecuencia mensual esperadas. */
    IF (SELECT COUNT_BIG(*) FROM oltp_resiliencia.estudiante
        WHERE codigo_universitario LIKE 'SYN-2026-%')<>200
        THROW 51010, 'Control de carga: se esperaban exactamente 200 estudiantes sintéticos.', 1;

    IF (SELECT COUNT_BIG(*) FROM #EstudianteMes)<>2400
        THROW 51011, 'Control de carga: se esperaban 2.400 combinaciones estudiante-mes.', 1;

    IF (SELECT COUNT(DISTINCT nombre) FROM oltp_resiliencia.estudiante
        WHERE codigo_universitario LIKE 'SYN-2026-%')<>200
        THROW 51013, 'Control de carga: los 200 estudiantes deben tener nombres sintéticos distintos.', 1;

    IF (SELECT COUNT(DISTINCT r.id_habito)
        FROM oltp_resiliencia.registro_diario r
        INNER JOIN #RegistrosSeed seed ON seed.id_registro=r.id_registro)<>3
        THROW 51014, 'Control de carga: deben aparecer los tres hábitos sintéticos.', 1;

    IF EXISTS (
        SELECT em.id_estudiante,em.mes,em.cantidad,COUNT(r.id_registro) AS registros
        FROM #EstudianteMes em
        LEFT JOIN #RegistrosSeed r
            ON r.id_estudiante=em.id_estudiante
           AND r.fecha>=em.mes
           AND r.fecha<DATEADD(MONTH,1,em.mes)
        GROUP BY em.id_estudiante,em.mes,em.cantidad
        HAVING COUNT(r.id_registro)<>em.cantidad
           OR COUNT(r.id_registro) NOT BETWEEN 5 AND 15
    )
        THROW 51012, 'Control de carga: cada estudiante debe tener entre 5 y 15 días registrados por mes.', 1;

    COMMIT TRANSACTION;

    SELECT
        (SELECT COUNT_BIG(*) FROM oltp_resiliencia.estudiante WHERE codigo_universitario LIKE 'SYN-2026-%') AS estudiantes_sinteticos,
        (SELECT COUNT_BIG(*) FROM oltp_resiliencia.terapeuta WHERE codigo_terapeuta LIKE 'SYN-TER-%') AS terapeutas_sinteticos,
        (SELECT COUNT_BIG(*) FROM oltp_resiliencia.sala_terapia WHERE codigo_sala LIKE 'SYN-SAL-%') AS salas_sinteticas,
        (SELECT COUNT_BIG(*) FROM oltp_resiliencia.evaluacion_clinica e JOIN oltp_resiliencia.estudiante s ON s.id_estudiante=e.id_estudiante WHERE s.codigo_universitario LIKE 'SYN-2026-%') AS evaluaciones_clinicas,
        (SELECT COUNT_BIG(*) FROM #RegistrosSeed) AS registros_habitos,
        (SELECT COUNT_BIG(*) FROM oltp_resiliencia.registro_meta_diaria m JOIN #RegistrosSeed r ON r.id_registro=m.id_registro) AS registros_metas,
        (SELECT COUNT_BIG(*) FROM #BRSSeed) AS evaluaciones_brs,
        (SELECT COUNT_BIG(*) FROM #PTGISeed) AS evaluaciones_ptgi;

    PRINT N'003_seed_sintetico.sql: carga sintética terminada. No representa a estudiantes reales.';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
GO
