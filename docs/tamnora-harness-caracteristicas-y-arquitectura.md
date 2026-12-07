# Tamnora Harness

## Características, principios y arquitectura de referencia para un AI Harness

**Documento:** visión funcional y técnica inicial\
**Proyecto:** Tamnora Harness\
**Versión:** 1.0\
**Fecha:** 7 de diciembre de 2026\
**Estado:** propuesta de arquitectura para orientar el diseño y la
implementación

------------------------------------------------------------------------

## 1. Resumen ejecutivo

Un buen **AI Harness** es la capa de software que rodea a uno o varios
modelos de inteligencia artificial y controla cómo reciben contexto,
utilizan herramientas, acceden a datos, mantienen estado y ejecutan
acciones.

No debe confundirse el Harness con el modelo de lenguaje (LLM). El
modelo genera resultados a partir de sus entradas; el Harness decide qué
información se le proporciona, qué capacidades tiene disponibles, qué
acciones puede ejecutar, cómo se validan esas acciones y cómo se
registra el resultado.

Tamnora Harness debería concebirse como una infraestructura modular
para:

-   Conectar distintos modelos y proveedores.
-   Crear y ejecutar agentes.
-   Proporcionar herramientas y controlar sus permisos.
-   Administrar contexto, sesiones y memoria.
-   Orquestar tareas y workflows.
-   Observar y auditar las ejecuciones.
-   Evaluar la calidad y seguridad de los agentes.
-   Controlar costos, recursos y versiones.

La plataforma de administración, monitoreo y evaluación se construye
alrededor del núcleo Harness. Por eso conviene distinguir dos conceptos:

-   **Harness Core:** runtime y mecanismos que controlan el ciclo de
    ejecución del agente.
-   **Harness Platform:** interfaz, administración, configuración,
    observabilidad, evaluaciones, gobierno e integraciones.

> Principio rector: todo lo que hace un agente debe poder observarse,
> medirse y auditarse; las acciones sensibles deben estar sujetas a
> políticas verificables y, cuando corresponda, aprobación humana.

## 2. Principios de diseño

1.  **Independencia del proveedor:** evitar depender de un único modelo
    o proveedor.
2.  **Modularidad:** modelos, herramientas, memoria y almacenamiento
    deben poder sustituirse.
3.  **Seguridad por defecto:** aplicar mínimo privilegio y denegar
    acciones no autorizadas.
4.  **Control antes de ejecutar:** validar acciones y parámetros antes
    de permitir efectos externos.
5.  **Observabilidad integral:** registrar las etapas relevantes de cada
    ejecución.
6.  **Evaluación continua:** medir calidad, seguridad, confiabilidad y
    costo.
7.  **Reproducibilidad operativa:** conservar información suficiente
    para reconstruir y analizar ejecuciones.
8.  **Privacidad:** minimizar, proteger y controlar la retención de
    datos.
9.  **Interoperabilidad:** favorecer estándares abiertos cuando sean
    adecuados.
10. **Intervención humana:** permitir revisión, aprobación, rechazo o
    cancelación.
11. **Resiliencia:** soportar errores, límites, reintentos,
    interrupciones y recuperación.
12. **Transparencia:** distinguir claramente entre acciones propuestas,
    autorizadas, ejecutadas y verificadas.

------------------------------------------------------------------------

# 3. Los pilares funcionales

## 3.1. Arquitectura y gestión de agentes

El sistema debe permitir crear, configurar, versionar y administrar
agentes independientes.

### Características

-   Creación y edición de agentes.
-   Identidad, nombre, descripción y propósito.
-   Instrucciones de sistema (system prompt).
-   Selección de modelo y proveedor.
-   Parámetros de generación.
-   Herramientas habilitadas.
-   Políticas y permisos.
-   Configuración de memoria.
-   Límites de ejecución y consumo.
-   Versionado de configuración.
-   Publicación y desactivación de agentes.
-   Agentes especializados.
-   Comunicación y delegación entre agentes, cuando el caso de uso lo
    requiera.

Cada agente debe tener una configuración independiente, versionada y
exportable.

### Configuración conceptual de un agente

``` yaml
agent:
  id: developer
  name: Developer Agent
  description: Asistente especializado en desarrollo de software
  model:
    provider: openai
    name: configurable-model
  instructions: ./prompts/developer.md
  tools:
    - filesystem.read
    - filesystem.write
    - terminal.execute
  memory:
    enabled: true
    scope: project
  execution:
    max_steps: 30
    timeout_seconds: 600
  policies:
    approval_required:
      - filesystem.delete
      - git.push
```

El ejemplo es ilustrativo: el formato definitivo debe definirse según
las necesidades del producto.

## 3.2. Herramientas y capacidades (Tools)

Las herramientas permiten que un agente interactúe con sistemas externos
y con su entorno de ejecución.

### Categorías de herramientas

  Categoría        Ejemplos de capacidades
  ---------------- ---------------------------------------------------------
  Archivos         Leer, crear, modificar, listar y eliminar archivos
  Terminal         Ejecutar comandos en un entorno controlado
  Código           Escribir, ejecutar, probar y depurar código
  Bases de datos   Consultar y modificar datos autorizados
  Web              Buscar, navegar y extraer información
  API              Consumir servicios REST y otros protocolos
  Git              Consultar repositorios, crear ramas y gestionar commits
  Comunicación     Integrar correo, Telegram, Slack u otros canales
  Sistema          Consultar procesos, servicios y recursos autorizados

### Requisitos de cada herramienta

-   Identificador único y descripción clara.
-   Esquema tipado de entrada y salida.
-   Validación de parámetros.
-   Autenticación y autorización.
-   Permisos por agente, usuario y entorno.
-   Límites de tiempo y recursos.
-   Manejo de errores.
-   Registro de invocaciones y resultados.
-   Versionado.
-   Posibilidad de requerir aprobación humana.
-   Control de efectos secundarios e idempotencia cuando corresponda.

**Importante:** una herramienta no debe confiar en que el modelo
respetará sus instrucciones. La autorización debe verificarse fuera del
modelo, en el runtime o en el servicio que ejecuta la acción.

## 3.3. Memoria y gestión del contexto

La memoria debe permitir conservar y recuperar información útil sin
introducir datos irrelevantes ni exceder el contexto disponible.

### Tipos conceptuales de memoria

  Tipo                Función
  ------------------- --------------------------------------------------
  Working Memory      Estado temporal de la ejecución actual
  Short-term Memory   Contexto reciente de una conversación o sesión
  Long-term Memory    Información persistente entre sesiones
  Episodic Memory     Registro resumido de experiencias y ejecuciones
  Semantic Memory     Conocimiento organizado y recuperable
  Shared Memory       Información compartida entre agentes autorizados

Estas categorías son una organización conceptual; no es obligatorio
implementar seis almacenes separados.

### Características

-   Memoria por usuario, agente, proyecto o sesión.
-   Persistencia configurable.
-   Resumen y compactación de contexto.
-   Recuperación contextual (RAG).
-   Búsqueda semántica y embeddings, cuando aporten valor.
-   Metadatos, procedencia y fecha de los recuerdos.
-   Actualización, caducidad y eliminación.
-   Control de acceso por ámbito.
-   Separación entre datos de distintos usuarios y proyectos.
-   Protección contra instrucciones maliciosas incorporadas en
    documentos recuperados.

### Recomendación

Separar claramente:

1.  **Historial:** qué ocurrió.
2.  **Memoria:** qué información conviene conservar.
3.  **Conocimiento:** qué documentos o fuentes se pueden consultar.
4.  **Estado de ejecución:** qué falta hacer para completar una tarea.

No todo el historial debe convertirse automáticamente en memoria
persistente.

## 3.4. Ejecución y orquestación

El Harness debe administrar el ciclo de vida completo de cada tarea.

### Capacidades

-   Ejecuciones síncronas y asíncronas.
-   Cola de trabajos.
-   Tareas en segundo plano.
-   Workflows de múltiples pasos.
-   Ejecución secuencial y paralela.
-   Delegación entre agentes.
-   Reintentos con políticas configurables.
-   Timeouts y cancelación.
-   Checkpoints.
-   Pausa y reanudación.
-   Recuperación ante interrupciones.
-   Límites de pasos, tokens, tiempo y costo.
-   Control de concurrencia.
-   Gestión de dependencias entre tareas.

### Estados sugeridos para una ejecución

  Estado             Descripción
  ------------------ ----------------------------
  QUEUED             En espera de ejecución
  RUNNING            En ejecución
  WAITING_APPROVAL   Esperando una aprobación
  PAUSED             Pausada
  COMPLETED          Finalizada correctamente
  FAILED             Finalizada con error
  CANCELLED          Cancelada
  EXPIRED            Venció el tiempo permitido

Los estados y transiciones deben estar definidos formalmente. Por
ejemplo, una ejecución no debería pasar de `CANCELLED` a `RUNNING` sin
crear una nueva ejecución o una operación explícita de recuperación.

### Execution Engine

El **Execution Engine** debería ser uno de los componentes centrales de
Tamnora Harness.

Cada ejecución debe ser una entidad independiente que contenga:

-   Identificador único.
-   Agente y versión utilizados.
-   Usuario o proceso que la inició.
-   Contexto y referencias de entrada.
-   Modelo y parámetros.
-   Estado actual.
-   Pasos ejecutados.
-   Herramientas invocadas.
-   Aprobaciones y decisiones de políticas.
-   Resultados y errores.
-   Métricas de tiempo y consumo.
-   Fechas de inicio y finalización.

Una ejecución debe poder pausarse, cancelarse, consultarse y, cuando la
arquitectura lo permita, reanudarse desde un checkpoint seguro.

## 3.5. Observabilidad y trazabilidad

No alcanza con registrar la respuesta final. Es necesario comprender el
recorrido operativo que produjo ese resultado.

### Información relevante

-   Identificador de ejecución y sesión.
-   Agente y versión.
-   Modelo y proveedor.
-   Duración total y por etapa.
-   Tokens de entrada y salida.
-   Costo estimado y moneda.
-   Herramientas invocadas.
-   Parámetros relevantes, con redacción de secretos.
-   Resultados y códigos de error.
-   Reintentos.
-   Decisiones de políticas.
-   Aprobaciones humanas.
-   Fuentes recuperadas y su procedencia.
-   Cambios de estado.

### Ejemplo de árbol de ejecución

``` text
Execution #000123
│
├── Agent: Developer
│
├── Step 01: Analyze request
│   └── LLM call
│
├── Step 02: Inspect project
│   └── Tool: filesystem.read
│
├── Step 03: Modify source
│   └── Tool: filesystem.write
│
├── Step 04: Run tests
│   └── Tool: terminal.execute
│
├── Step 05: Verify changes
│   └── Test results
│
└── Step 06: Final response
```

El árbol es una representación de eventos y etapas observables. No
implica que se deba registrar ni exponer el razonamiento interno privado
del modelo.

### Estándares recomendados

Adoptar **OpenTelemetry (OTel)** para trazas, métricas y logs,
utilizando las convenciones semánticas de GenAI que correspondan. Esto
facilita integrar herramientas de monitoreo sin atar el producto a un
proveedor.

### Privacidad de la telemetría

-   No registrar API keys, contraseñas ni tokens secretos.
-   Redactar o excluir datos personales y sensibles.
-   Definir políticas de retención.
-   Restringir quién puede consultar prompts y resultados.
-   Cifrar datos en tránsito y en reposo.
-   Separar metadatos operativos del contenido sensible.
-   Permitir configurar qué contenido se registra.

La observabilidad debe permitir investigar incidentes sin recolectar
indiscriminadamente toda la información del usuario.

## 3.6. Seguridad y control

La seguridad debe formar parte del núcleo del Harness, no ser una
funcionalidad agregada al final.

### Controles fundamentales

-   Sandbox de ejecución.
-   Mínimo privilegio.
-   Permisos por usuario, agente, herramienta y entorno.
-   Gestión segura de credenciales.
-   Variables de entorno protegidas.
-   Restricción de directorios y recursos.
-   Allowlist y denylist de comandos, cuando corresponda.
-   Límites de CPU, memoria, red y tiempo.
-   Aprobación humana para operaciones sensibles.
-   Auditoría de acciones.
-   Validación de entradas y salidas.
-   Separación entre entornos de desarrollo, prueba y producción.
-   Políticas de acceso a datos.
-   Detección y mitigación de prompt injection.

### Modelo de autorización

Una acción debe evaluarse considerando, como mínimo:

-   Quién solicita la acción.
-   Qué agente intenta ejecutarla.
-   Qué herramienta se utilizará.
-   Sobre qué recurso actuará.
-   En qué entorno.
-   Qué permisos posee.
-   Qué política se aplica.
-   Si requiere aprobación.

### Principio de autorización

El modelo puede proponer una acción, pero no debe decidir por sí solo si
está autorizado a ejecutarla.

El Harness debe poder:

-   `ALLOW`: permitir.
-   `DENY`: rechazar.
-   `ASK`: solicitar aprobación.
-   `DEFER`: postergar hasta cumplir una condición.

La protección contra prompt injection debe tratarse como defensa en
profundidad. No existe una garantía general de eliminar por completo
este riesgo; los controles efectivos limitan el impacto de las
instrucciones maliciosas.

## 3.7. Evaluación y benchmarking

El Harness debe medir si los agentes cumplen sus objetivos de manera
confiable, segura y eficiente.

### Capacidades

-   Tests de prompts.
-   Tests de herramientas.
-   Casos de prueba funcionales.
-   Evaluación de resultados.
-   Comparación entre modelos.
-   Comparación entre versiones de agentes.
-   Evaluación automática y humana.
-   Detección de regresiones.
-   Benchmarks personalizados.
-   Evaluaciones offline y sobre ejecuciones reales, con controles de
    privacidad.
-   Umbrales para aprobar o bloquear publicaciones.

### Indicadores sugeridos

  -----------------------------------------------------------------------
  Indicador                           Qué mide
  ----------------------------------- -----------------------------------
  Task success rate                   Porcentaje de tareas completadas
                                      correctamente

  Execution success rate              Porcentaje de ejecuciones sin
                                      errores operativos

  Tool correctness                    Uso correcto de herramientas

  Output quality                      Calidad del resultado

  Groundedness                        Respaldo del resultado en fuentes
                                      disponibles

  Safety compliance                   Cumplimiento de políticas de
                                      seguridad

  Latency                             Tiempo de respuesta

  Token usage                         Consumo de tokens

  Cost per task                       Costo estimado por tarea

  Human intervention rate             Frecuencia de intervención humana
  -----------------------------------------------------------------------

Los valores de ejemplo deben obtenerse de pruebas reales; no conviene
establecer objetivos arbitrarios sin una línea de base.

### Ejemplo de reporte ilustrativo

  Indicador                        Resultado hipotético
  ------------------------------ ----------------------
  Tareas completadas                               92 %
  Ejecuciones exitosas                             96 %
  Uso correcto de herramientas                     94 %
  Respuestas satisfactorias                        89 %
  Tiempo promedio                                 8,4 s
  Costo promedio                              USD 0,018

Estos números son ficticios y solo muestran cómo podría presentarse un
reporte.

## 3.8. Gestión de modelos y proveedores

El Harness debe ofrecer una capa de abstracción para cambiar de modelo
sin tener que reescribir los agentes.

### Proveedores y entornos posibles

-   OpenAI.
-   Anthropic.
-   Google Gemini.
-   DeepSeek.
-   Mistral.
-   Ollama.
-   LM Studio.
-   llama.cpp.
-   Endpoints compatibles con la API de OpenAI.
-   Otros proveedores incorporados mediante adaptadores.

La disponibilidad y compatibilidad de funciones dependerá de cada
proveedor y modelo.

### Características

-   Registro de proveedores.
-   Configuración de modelos.
-   Gestión segura de API keys.
-   Model routing.
-   Fallback configurable.
-   Selección según costo o capacidad.
-   Límites de consumo.
-   Métricas por modelo.
-   Comparación de rendimiento.
-   Compatibilidad de herramientas y formatos.
-   Configuración de modelos locales y remotos.

### Ejemplo de enrutamiento

Una tarea sencilla puede asignarse a un modelo económico, mientras que
una tarea compleja puede derivarse a un modelo más capaz.

La selección debe basarse en políticas explícitas y evaluaciones, no
solamente en el nombre o la reputación del modelo.

## 3.9. Versionado y reconstrucción de ejecuciones

El sistema debe conservar la información necesaria para entender qué
configuración produjo un resultado.

### Datos a versionar o referenciar

-   Configuración del agente.
-   Versión del prompt.
-   Modelo y proveedor.
-   Parámetros de generación.
-   Versiones de herramientas.
-   Configuración de políticas.
-   Referencias al contexto utilizado.
-   Versiones de documentos o fuentes recuperadas, cuando sea posible.
-   Entradas y salidas relevantes, sujetas a las políticas de
    privacidad.
-   Resultados de validaciones.
-   Aprobaciones.

### Objetivos

-   Comparar ejecuciones.
-   Detectar cambios de comportamiento.
-   Identificar regresiones.
-   Investigar errores.
-   Repetir pruebas con la misma configuración.
-   Reconstruir la secuencia de acciones.

**Aclaración:** los modelos generativos son no deterministas. Registrar
toda la configuración permite reconstruir y analizar una ejecución, pero
no garantiza que una nueva ejecución produzca exactamente la misma
respuesta. Para una reproducción más fiel también deben conservarse,
cuando sea viable, las versiones de datos, herramientas, dependencias y
resultados externos.

## 3.10. Interfaz de administración

La plataforma necesita una interfaz clara para configurar, ejecutar,
supervisar y evaluar agentes.

### Módulos sugeridos

  Módulo        Responsabilidad
  ------------- -----------------------------------------
  Dashboard     Estado general, métricas y actividad
  Agents        Creación y administración de agentes
  Workflows     Orquestación y automatización
  Tools         Herramientas, conectores y permisos
  Memory        Memoria, contexto y conocimiento
  Executions    Historial, estados y trazas
  Evaluations   Tests, benchmarks y comparaciones
  Models        Proveedores, modelos y consumo
  Security      Políticas, permisos y auditoría
  Settings      Configuración general e infraestructura

### Vistas especialmente importantes

-   Detalle de agente y sus versiones.
-   Editor de instrucciones.
-   Configuración de herramientas y permisos.
-   Ejecución en vivo.
-   Árbol de trazas y timeline.
-   Visor de entradas y salidas con datos sensibles protegidos.
-   Bandeja de aprobaciones pendientes.
-   Comparador de ejecuciones.
-   Panel de costos y consumo.
-   Resultados de evaluaciones.

------------------------------------------------------------------------

# 4. Arquitectura lógica de referencia

Una posible separación de componentes para Tamnora Harness sería:

``` text
                         TAMNORA HARNESS
                                │
                ┌───────────────┴───────────────┐
                │       Management Platform     │
                │ Dashboard / Agents / Policies │
                │ Evaluations / Observability   │
                └───────────────┬───────────────┘
                                │
                ┌───────────────┴───────────────┐
                │          HARNESS CORE         │
                │                               │
                │  Agent Runtime                │
                │  Execution Engine             │
                │  Context Manager              │
                │  Tool Registry                │
                │  Policy Engine                │
                │  Model Router                 │
                │  Approval Manager             │
                └──────┬────────┬────────┬───────┘
                       │        │        │
                 ┌─────┘        │        └─────┐
                 │              │              │
          ┌──────▼─────┐ ┌──────▼─────┐ ┌──────▼──────┐
          │  Providers │ │   Tools    │ │   Memory    │
          │            │ │            │ │             │
          │ OpenAI     │ │ Filesystem │ │ Session     │
          │ Anthropic  │ │ Terminal   │ │ Persistent  │
          │ Gemini     │ │ Database   │ │ Vector/RAG  │
          │ Ollama     │ │ APIs / Web │ │ Knowledge   │
          └────────────┘ └────────────┘ └─────────────┘
                                │
                      ┌─────────▼─────────┐
                      │ Observability     │
                      │ Logs / Metrics    │
                      │ Traces / Auditing │
                      └───────────────────┘
```

Este esquema es conceptual. La implementación puede distribuir los
componentes en procesos o servicios diferentes según las necesidades de
escalabilidad, aislamiento y operación.

## 4.1. Responsabilidades del núcleo

  Componente         Responsabilidad
  ------------------ --------------------------------------
  Agent Runtime      Ejecutar el ciclo de vida del agente
  Execution Engine   Administrar tareas, pasos y estados
  Context Manager    Construir y limitar el contexto
  Tool Registry      Descubrir y resolver herramientas
  Policy Engine      Autorizar o rechazar acciones
  Model Router       Seleccionar proveedor y modelo
  Approval Manager   Gestionar aprobaciones humanas
  Memory Manager     Recuperar y persistir memoria
  Trace Manager      Emitir eventos y trazas

## 4.2. Ciclo de ejecución conceptual

1.  Recibir una solicitud.
2.  Autenticar al iniciador y establecer el contexto.
3.  Crear una ejecución.
4.  Resolver agente, versión y políticas.
5.  Recuperar el contexto y la memoria autorizados.
6.  Seleccionar el modelo.
7.  Enviar la solicitud al modelo.
8.  Interpretar la respuesta y detectar llamadas a herramientas.
9.  Validar parámetros y permisos.
10. Solicitar aprobación si la política lo requiere.
11. Ejecutar la herramienta en un entorno controlado.
12. Registrar el resultado.
13. Continuar, reintentar, pausar o finalizar según corresponda.
14. Validar el resultado final.
15. Registrar métricas, estado y trazas.
16. Entregar la respuesta.

El ciclo debe tener límites explícitos de pasos, tiempo, tokens y costo
para evitar ejecuciones infinitas o descontroladas.

------------------------------------------------------------------------

# 5. Roadmap recomendado

No conviene implementar todos los módulos al mismo tiempo. La propuesta
es construir primero un núcleo pequeño, seguro y medible.

## Etapa 1 --- Core funcional

**Objetivo:** ejecutar agentes con modelos y herramientas.

-   Arquitectura base.
-   Abstracción de proveedores.
-   Registro de modelos.
-   Configuración y versionado básico de agentes.
-   System prompts.
-   Registro de herramientas.
-   Validación de entradas.
-   Execution Engine inicial.
-   Estados de ejecución.
-   Historial básico.

**Criterio de salida:** un agente puede recibir una tarea, utilizar
herramientas autorizadas y finalizar dejando un registro consultable.

## Etapa 2 --- Contexto y observabilidad

**Objetivo:** entender y administrar las ejecuciones.

-   Context Manager.
-   Memoria de sesión.
-   Persistencia de ejecuciones.
-   Trazas por paso.
-   Métricas de tokens y latencia.
-   Manejo de errores y reintentos.
-   Checkpoints y recuperación inicial.
-   Integración con OpenTelemetry.
-   Políticas de retención y redacción de datos.

**Criterio de salida:** una ejecución puede inspeccionarse desde su
inicio hasta su finalización, con sus herramientas, estados y métricas.

## Etapa 3 --- Seguridad y workflows

**Objetivo:** habilitar operaciones más complejas con control.

-   Policy Engine.
-   Permisos granulares.
-   Sandbox.
-   Aprobaciones humanas.
-   Cola de trabajos.
-   Ejecuciones asíncronas.
-   Workflows.
-   Cancelación y pausas.
-   Límites de recursos.
-   Auditoría de seguridad.

**Criterio de salida:** las acciones sensibles se bloquean o requieren
aprobación de acuerdo con políticas verificables.

## Etapa 4 --- Evaluación y optimización

**Objetivo:** medir y mejorar sistemáticamente los agentes.

-   Suite de evaluaciones.
-   Benchmarks propios.
-   Comparación de modelos.
-   Comparación de versiones.
-   Evaluaciones de seguridad.
-   Detección de regresiones.
-   Model routing avanzado.
-   Optimización de costos.
-   Reportes y alertas.

**Criterio de salida:** los cambios de agentes y modelos pueden
compararse con pruebas repetibles y criterios de aceptación definidos.

## Etapa 5 --- Ecosistema y capacidades avanzadas

**Objetivo:** convertir el núcleo en una plataforma extensible.

-   Multiagente.
-   Delegación y coordinación.
-   Memoria compartida con permisos.
-   Marketplace o catálogo de herramientas.
-   Integraciones MCP y otros protocolos pertinentes.
-   API pública y SDK.
-   Plugins.
-   Gestión multiusuario y multi-proyecto.
-   Políticas organizacionales.
-   Inventario de agentes, modelos y herramientas.

Estas capacidades son una evolución posible, no requisitos para la
primera versión.

------------------------------------------------------------------------

# 6. Indicadores de madurez del Harness

Para medir la calidad del producto, propongo evaluar estas dimensiones:

  -----------------------------------------------------------------------
  Dimensión                           Pregunta de control
  ----------------------------------- -----------------------------------
  Portabilidad                        ¿Se puede cambiar de proveedor sin
                                      reescribir el agente?

  Seguridad                           ¿Las acciones se autorizan fuera
                                      del modelo?

  Aislamiento                         ¿Cada ejecución tiene límites y
                                      recursos controlados?

  Observabilidad                      ¿Se puede reconstruir la secuencia
                                      de acciones?

  Evaluación                          ¿Se mide la calidad antes y después
                                      de los cambios?

  Resiliencia                         ¿Se recupera de fallos sin duplicar
                                      acciones?

  Privacidad                          ¿Se controla qué datos se almacenan
                                      y durante cuánto tiempo?

  Reproducibilidad                    ¿Se conserva la configuración y
                                      procedencia de cada ejecución?

  Gobernanza                          ¿Se sabe qué agentes, modelos y
                                      herramientas están habilitados?

  Extensibilidad                      ¿Se pueden agregar proveedores y
                                      herramientas sin modificar el
                                      núcleo?
  -----------------------------------------------------------------------

------------------------------------------------------------------------

# 7. Decisiones técnicas que conviene tomar antes de implementar

Estas decisiones afectan el diseño de datos y la arquitectura:

1.  ¿El Harness será una librería, un servicio runtime o ambas cosas?
2.  ¿Las ejecuciones correrán localmente, en servidores remotos o en
    ambos?
3.  ¿Qué nivel de aislamiento tendrá cada ejecución?
4.  ¿Cómo se representarán los agentes y sus versiones?
5.  ¿Qué base de datos almacenará agentes, sesiones, ejecuciones y
    auditorías?
6.  ¿Qué backend se utilizará para memoria semántica, si se necesita?
7.  ¿Cómo se registrarán y versionarán las herramientas?
8.  ¿Qué estándar de trazabilidad se adoptará?
9.  ¿Cómo se manejarán secretos y credenciales?
10. ¿Qué acciones exigirán aprobación humana?
11. ¿Qué datos se guardarán y cuáles se redactarán?
12. ¿Cómo se establecerán límites de costo y consumo?
13. ¿Qué garantías de recuperación se ofrecerán?
14. ¿Cómo se aislarán usuarios, proyectos y organizaciones?

No es necesario resolver todas las decisiones con la misma profundidad
antes de empezar, pero sí conviene definir las que afectan seguridad,
persistencia y ejecución.

------------------------------------------------------------------------

# 8. Principios que no deberían negociarse

-   El modelo nunca debe ser la autoridad final de permisos.
-   Ninguna herramienta debe ejecutar acciones sin validación de
    autorización.
-   Los secretos nunca deben exponerse en prompts ni registros.
-   Las ejecuciones deben tener límites de recursos.
-   Las acciones sensibles deben poder requerir aprobación humana.
-   Los registros deben proteger la privacidad.
-   Los resultados del modelo deben validarse antes de producir efectos
    importantes.
-   Las operaciones con efectos secundarios deben contemplar
    idempotencia y recuperación.
-   Las versiones de agentes, prompts y herramientas deben quedar
    identificadas.
-   Las evaluaciones deben formar parte del ciclo de desarrollo y
    publicación.
-   La plataforma debe poder cambiar de modelo sin depender de una
    implementación específica.
-   Los agentes no deben tener más acceso del que necesitan.

------------------------------------------------------------------------

# 9. Conclusión y visión de producto

Tamnora Harness debería aspirar a ser una plataforma de infraestructura,
ejecución, control y evaluación de agentes de inteligencia artificial.

Su valor diferencial no debería estar solamente en permitir conversar
con distintos modelos o conectar herramientas. Debería estar en ofrecer
una capa consistente que permita operar agentes con seguridad,
trazabilidad, medición y capacidad de evolución.

La idea central es construir un núcleo que pueda servir para distintos
escenarios:

-   Asistentes conversacionales.
-   Agentes de programación.
-   Agentes de investigación.
-   Automatizaciones empresariales.
-   Agentes que interactúan con bases de datos.
-   Sistemas multiagente.
-   Agentes locales y remotos.

**Visión:** un Harness independiente del modelo, extensible mediante
herramientas, seguro por diseño, observable de extremo a extremo y
evaluable de manera continua.

------------------------------------------------------------------------

# 10. Referencias técnicas

Las siguientes fuentes respaldan los principios y prácticas mencionados.
Son referencias para profundizar, no una especificación única que
Tamnora Harness deba implementar íntegramente.

1.  **Australian Cyber Security Centre (ACSC) --- Agentic AI
    harnesses.** Explica el papel del Harness como capa que conecta el
    LLM con herramientas, datos, memoria y workflows, y destaca
    permisos, aislamiento, aprobaciones y registros.\
    https://www.cyber.gov.au/sites/default/files/2026-10/Agentic%20AI%20harnesses%20%28September%202026%29.pdf

2.  **Microsoft Learn --- Observability for Generative AI and agentic AI
    systems.** Recomendaciones sobre trazas, métricas, evaluación,
    seguridad y privacidad en sistemas de IA.\
    https://learn.microsoft.com/en-us/security/zero-trust/sfi/observability-ai-systems

3.  **OpenTelemetry --- Building an Agent Harness for OTel
    Instrumentation with GenAI Semantic Conventions and Weaver.**
    Ejemplo de instrumentación de agentes con convenciones semánticas y
    validación de telemetría.\
    https://opentelemetry.io/blog/2026/agent-harness-genai-instrumentation/

4.  **OWASP GenAI Security Project --- Agent Control Standard.**
    Referencia para controles preventivos, decisiones de autorización y
    trazabilidad de acciones de agentes.\
    https://owaspacs.org/docs/topics/core_concepts/

5.  **OWASP GenAI Security Project --- Agent Control Standard: Trace.**
    Explica la reconstrucción de sesiones y el uso de OpenTelemetry y
    OCSF para registrar eventos.\
    https://owaspacs.org/docs/spec/trace/

6.  **Amazon OpenSearch --- AI observability.** Referencia de trazas
    jerárquicas, evaluaciones y convenciones de telemetría para
    aplicaciones GenAI.\
    https://docs.aws.amazon.com/opensearch-service/latest/developerguide/observability-ai.html

------------------------------------------------------------------------

**Fin del documento.**
