# Chatbots de ResiliaUNT

ResiliaUNT incorpora dos asistentes conectados a Groq desde el backend Next.js. El proveedor de lenguaje no consulta la base de datos directamente: el servidor recupera datos estructurados del backend asociado a la sesión, limita el alcance y envía únicamente ese contexto autorizado.

## Nexo — terapeuta

Nexo resume datos descriptivos de la cartera vigente asignada al terapeuta autenticado: BRS, pensamientos intrusivos con período de referencia de siete días, PTGI-21 global, distribución por ciclo/turno, hábitos, metas, red de apoyo y tendencias mensuales. No ofrece acceso general a los 200 estudiantes desde cualquier terapeuta.

Cuando la sesión usa Azure SQL, el contexto se genera desde \`src/lib/chatbot/azure-context.ts\` mediante consultas SQL predefinidas sobre OLTP y DataMart. Los estudiantes se filtran con \`getAzureVisibleStudentIds\`; no se unen tablas de hechos de distinta granularidad. Cuando la sesión corresponde al backend heredado Supabase, se conserva el constructor anterior de \`src/lib/chatbot/context.ts\`.

Nexo no diagnostica, no clasifica estudiantes por riesgo, no determina urgencia y no toma decisiones clínicas. Las comparaciones son descriptivas y no demuestran efectividad ni causalidad.

## Brújula — estudiante

Brújula ayuda a navegar ResiliaUNT y explica los indicadores, hábitos, metas y sesiones del estudiante autenticado. En Azure utiliza \`buildAzureStudentContext\`, que consulta únicamente el identificador del propio perfil. En sesiones heredadas Supabase sigue disponible el contexto previo.

Brújula no inventa indicaciones profesionales: el sistema no contiene prescripciones estructuradas. No pide relatos íntimos, no diagnostica ni recomienda tratamientos. Ante consultas sensibles deriva al profesional asignado.

## Avisos de contacto

Las rutas \`/api/chatbot/alerts\` conservan el backend correspondiente a cada sesión:

- Azure SQL: \`src/lib/chatbot/azure-alerts.ts\` y la tabla \`oltp_resiliencia.chatbot_alerta\`.
- Supabase heredado: \`public.chatbot_alertas\`, con sus políticas RLS y las funciones anteriores.

Los avisos solo contienen estudiante, terapeuta, tipo, estado y marcas de tiempo. No almacenan el texto de la conversación. Un aviso registrado no equivale a una llamada, correo o contacto humano realizado, y no garantiza respuesta inmediata.

**Instalación pendiente para Azure:** ejecutar una vez \`database/azure-sql/012_chatbot_alertas.sql\` dentro de \`ResiliaUNT_DB\`. No se necesita regenerar cuentas ni reconstruir el DataMart. Mientras ese script no esté instalado, los mensajes ordinarios de Nexo y Brújula pueden usar el contexto Azure, pero la persistencia de solicitudes/avisos devolverá un mensaje que solicita instalar la tabla.

## Privacidad y límites

- Groq se invoca solo desde \`src/app/api/chat/route.ts\`; las claves nunca se envían al navegador.
- Groq no genera SQL ni ejecuta herramientas. El backend prepara consultas fijas y valida el alcance antes de llamar al modelo.
- El terapeuta solo recibe estudiantes sintéticos activos asignados a su \`id_terapeuta\`.
- El estudiante solo recibe datos del perfil propio.
- No se almacena un historial de conversaciones en ResiliaUNT. Los mensajes recientes y el resumen estructurado autorizado se transmiten al proveedor para generar la respuesta actual.
- Las respuestas prioritarias usan patrones de texto simples; no son un detector exhaustivo ni sustituyen supervisión humana. Si no se puede guardar un aviso, el sistema no afirma que se haya registrado.
- El proyecto permanece en entorno de datos sintéticos. Antes de incorporar datos reales se necesita revisión institucional de privacidad, consentimiento, retención, salvaguarda y protocolos profesionales.

## Variables de Render

Todas son variables privadas del servidor; nunca usar el prefijo \`NEXT_PUBLIC_\`.

| Variable | Uso |
|---|---|
| \`GROQ_API_KEY\` | Clave por defecto compartida por ambos asistentes |
| \`GROQ_MODEL\` | Modelo por defecto |
| \`GROQ_API_KEY_THERAPIST\` | Clave opcional exclusiva de Nexo |
| \`GROQ_MODEL_THERAPIST\` | Modelo opcional exclusivo de Nexo |
| \`GROQ_API_KEY_STUDENT\` | Clave opcional exclusiva de Brújula |
| \`GROQ_MODEL_STUDENT\` | Modelo opcional exclusivo de Brújula |
| \`GROQ_API_BASE_URL\` | Opcional; por defecto \`https://api.groq.com/openai/v1\` |

Si no hay clave y modelo configurados, el panel permanece visible y la API responde con un aviso de configuración pendiente.

## Rutas

- \`POST /api/chat\`: conversación efímera según rol y backend de la sesión.
- \`GET /api/chatbot/alerts\`: avisos pendientes del terapeuta asignado.
- \`POST /api/chatbot/alerts\`: solicitud de contacto del estudiante, sin texto libre.
- \`PATCH /api/chatbot/alerts\`: marcar un aviso propio como atendido.
