# Moniverso Stats

Proyecto de análisis de datos de Moniverso Editorial. Reúne las estadísticas del catálogo de libros y los vídeos publicados en las redes sociales en un histórico diario.

## Datos

El archivo central es [data/estadisticas.csv](data/estadisticas.csv), en UTF-8. Cada fila contiene una métrica de un libro o vídeo para una fecha UTC. Las observaciones de días anteriores se conservan; una nueva ejecución en la misma fecha sustituye las observaciones de la fuente si la extracción termina correctamente.

| Fuente | Métricas que solicita el colector |
|---|---|
| Moniverso | Descargas completadas, lecturas, valoraciones, media sobre 5 y comentarios |
| YouTube | Visualizaciones, Me gusta y comentarios |
| Instagram | Visualizaciones, alcance, Me gusta, comentarios, compartidos y guardados |
| Facebook | Visualizaciones y reacciones de los vídeos accesibles mediante la API de la página |
| X | Visualizaciones de vídeo, impresiones, Me gusta, respuestas, republicaciones y citas |
| Threads | Visualizaciones de publicaciones con vídeo, Me gusta, respuestas, republicaciones, citas y compartidos |
| TikTok | Visualizaciones, Me gusta, comentarios y compartidos |

Cada plataforma tiene además una fila de estado diaria, con 'ok', 'sin_configurar' o un código de error. Una fuente sin acceso no produce métricas. Si falla una actualización, conserva las observaciones anteriores y registra el fallo. Las métricas que la API omite quedan ausentes; los ceros reales se conservan.

Moniverso y las seis cuentas de redes tienen observaciones reales. GitHub Actions utiliza herramientas libres para renovar las métricas públicas sin sesiones de navegador; la cobertura de cada captura se indica en su fila de estado.

### Diccionario de datos

| Columna | Significado |
|---|---|
| fecha_utc | Día de recogida, ISO 8601 |
| plataforma | Origen de la observación |
| tipo | libro, video o estado |
| id | Identificador remoto del vídeo; para libros se deriva del título, por lo que un cambio de título puede cambiar el ID |
| titulo | Título o texto de publicación |
| categoria | Categoría del catálogo o tipo de medio, cuando existe |
| url | Enlace del contenido o catálogo |
| publicado | Fecha de publicación, cuando la fuente la facilita |
| metrica | Nombre de la medida |
| valor | Valor numérico acumulado en el momento de la captura |
| estado | Resultado de la extracción |

Las métricas de audiencia tienen definiciones distintas en cada red, por ejemplo, las visualizaciones de Threads corresponden a la exposición de la publicación. Para estimar el crecimiento entre dos días, resta los valores acumulados de la misma plataforma, ID y métrica. No se deben sumar las capturas diarias acumuladas ni interpretar su suma como usuarios únicos.

## Actualización automática

[GitHub Actions](../../actions) ejecuta el colector todos los días a las 06:17 y 18:17 UTC y permite iniciarlo manualmente. El CSV actualizado se guarda mediante un commit. GitHub puede retrasar los cron y, en repositorios públicos, desactivarlos si no hay actividad durante 60 días.

También se puede ejecutar localmente con Node.js 24, sin instalar dependencias:

    node src/actualizar.mjs

## Captura automática de métricas públicas

El colector utiliza software de código abierto sin suscripción:

- [yt-dlp](https://github.com/yt-dlp/yt-dlp) para enumerar los vídeos de YouTube y TikTok y consultar los vídeos individuales de YouTube, TikTok, Instagram, Facebook y X. Solo se solicita metadatos, sin descargar el vídeo.
- [Instaloader](https://github.com/instaloader/instaloader) para descubrir publicaciones con vídeo de Instagram.
- [threads-cli](https://github.com/tamnd/threads-cli) para enumerar publicaciones de Threads y sus interacciones públicas.

GitHub Actions instala versiones fijadas y verifica los checksums de los ejecutables. La ejecución de prueba en GitHub recuperó Moniverso, Instagram, X, Threads y TikTok; las solicitudes públicas de YouTube y Facebook no devolvieron métricas allí. Las seis redes se recuperaron desde Windows sin usar Chrome.

Como respaldo, el Programador de tareas de Windows ejecuta Moniverso Stats diariamente a las 10:15 y publica el CSV en este repositorio. Requiere que el equipo esté disponible y la sesión de Windows iniciada, pero funciona sin abrir Chrome o Codex. GitHub Actions marca YouTube y Facebook como `pendiente_local` hasta que llegue una captura del día desde Windows, y conserva dicha captura en ejecuciones posteriores. Si en el futuro se configuran sus APIs oficiales, estas se intentarán primero desde GitHub. Las herramientas y el registro local están en `.local-tools/` (excluida de Git). En cualquier otro equipo, instala las herramientas en PATH, instala Instaloader para Python e indica `PUBLIC_STATS=1` al ejecutar `node src/actualizar.mjs`.

Los estados `ok_publico` y `parcial_publico` reflejan la recuperación automatizada. `error_publico` indica que no se han recuperado métricas. El descubrimiento de Facebook y X consulta gratuitamente las páginas públicas de [Moniverso en Facebook](https://www.facebook.com/moniverso.2026/reels/) y [@Moniverso7 en X](https://x.com/Moniverso7), identifica los reels y publicaciones con vídeo recientes y los incorpora al histórico sin duplicar identificadores. En Facebook se usa el HTML público preparado para indexación, el ID de la página y el ID del propietario, y en X se comprueban los enlaces de la cuenta y la presencia de vídeo en el artículo. Se verifican las métricas de los vídeos conocidos y nuevos con yt-dlp. La ventana reciente de los perfiles puede ser limitada (en la primera prueba: diez reels de Facebook y cinco publicaciones de X), por lo que la frecuencia diaria es importante. Si se encuentra un vídeo antes de poder recuperar sus métricas, se guarda con la métrica `registro_publico=1` para volver a intentar su consulta; ese valor indica un registro, no una interacción. GitHub también intenta detectar nuevos reels de Facebook aunque su métrica de reproducciones deba actualizarse desde Windows.

Las cifras de reproducción pública de Facebook se almacenan como `reproducciones_publicas` y las vistas de publicaciones de X como `impresiones`. Las métricas privadas o no expuestas por la fuente se omiten.

La recopilación diaria también consulta [@usuinaflor en TikTok](https://www.tiktok.com/@usuinaflor) y [@usuinaflor en Instagram](https://www.instagram.com/usuinaflor/reels/). De estas dos cuentas se incorporan únicamente los vídeos identificados como Kra o Juan de la tinaja por su título o texto de publicación. La cuenta se identifica por el enlace de cada vídeo, de modo que se pueden consultar sus cifras por separado sin duplicar la misma publicación. Si la plataforma restringe la enumeración, el estado diario se marca como parcial y los datos anteriores se conservan.

Para reintentar únicamente estas plataformas sin modificar las observaciones del resto:

    node src/actualizar.mjs --platforms instagram,tiktok

## Captura histórica mediante Chrome

La automatización local de Chrome está pausada. Los siguientes perfiles y superficies se usaron para la primera captura histórica:

| Red | Cuenta y vista |
|---|---|
| YouTube | [Moniverso Editorial, YouTube Studio](https://studio.youtube.com/channel/UCIE-aF9_C67u0kYdiw2uQ-Q/videos/short) |
| TikTok | [@moniverso5, TikTok Studio](https://www.tiktok.com/tiktokstudio/content) |
| Instagram | [@moniverso7, Reels](https://www.instagram.com/moniverso7/reels/) |
| Threads | [@moniverso7, Insights](https://www.threads.com/insights/) |
| X | [@Moniverso7, perfil](https://x.com/Moniverso7) |
| Facebook | [Moniverso, Biblioteca de contenido](https://www.facebook.com/professional_dashboard/content/content_library/) |

La captura requiere el ordenador disponible, Codex y las sesiones de Chrome iniciadas. Si una red no permite leer un dato, se omite la métrica. Los estados de navegador son:

- `ok_navegador`: captura de la lista consultada completada.
- `parcial_navegador`: algunos datos o publicaciones no se han podido comprobar.
- `error_navegador`: no se ha podido recopilar esa red.
- `pendiente_navegador`: GitHub Actions ha actualizado Moniverso y todavía falta la captura local de esa fecha.

Para introducir observaciones verificadas del navegador, el colector acepta un archivo JSON temporal con esta estructura:

```json
{
  "youtube": {
    "estado": "ok_navegador",
    "videos": [
      {
        "id": "identificador-del-video",
        "titulo": "Título",
        "url": "https://www.youtube.com/watch?v=identificador-del-video",
        "publicado": "2026-12-18",
        "categoria": "Short",
        "metricas": { "visualizaciones": 10, "comentarios": 0 }
      }
    ]
  }
}
```

    node src/actualizar.mjs --browser capturas-browser.tmp

El ejemplo contiene datos ficticios. El JSON temporal se excluye de Git; solo se publica el histórico central. Las capturas parciales añaden o actualizan las métricas verificadas sin borrar otras observaciones del mismo día. El colector remoto conserva el estado local de ese día si la API sigue sin configurar.

## Configurar APIs de redes (alternativa al navegador)

En [Settings > Secrets and variables > Actions](../../settings/secrets/actions), crea las credenciales como **Secrets** y los identificadores como **Variables**. El repositorio y el CSV son públicos: las métricas de analítica obtenidas con permisos de propietario también se publicarán al activar cada integración. Configura únicamente cuentas y métricas autorizadas para esa publicación.

| Red | Secrets | Variables | Acceso necesario |
|---|---|---|---|
| YouTube | YOUTUBE_API_KEY | YOUTUBE_CHANNEL_ID | YouTube Data API v3 habilitada; ID del canal |
| Instagram | INSTAGRAM_ACCESS_TOKEN | INSTAGRAM_ACCOUNT_ID | Cuenta profesional conectada a Facebook y permiso de lectura y gestión de insights |
| Facebook | FACEBOOK_ACCESS_TOKEN | FACEBOOK_PAGE_ID | Token de la página con permiso de lectura de vídeos e insights |
| X | X_BEARER_TOKEN | X_USER_ID | Aplicación con acceso de lectura al endpoint de publicaciones y medios |
| Threads | THREADS_ACCESS_TOKEN | THREADS_ACCOUNT_ID | Token de la cuenta con threads_basic y threads_manage_insights |
| TikTok | TIKTOK_ACCESS_TOKEN | — | Token del usuario con video.list |

Los tokens tienen caducidad según la plataforma. Renueva los secretos cuando corresponda; este proyecto todavía no automatiza la renovación OAuth. La versión de Meta Graph puede configurarse con la variable META_GRAPH_VERSION (por defecto v25.0).

Referencias de integración:

- [CSV de Moniverso](https://moniverso.com/api/stats.csv)
- [YouTube Data API](https://developers.google.com/youtube/data/sample_requests)
- [Meta Insights](https://developers.facebook.com/docs/insights/references/)
- [Threads API](https://developers.facebook.com/docs/threads/)
- [X API](https://docs.x.com/x-api)
- [TikTok Display API](https://developers.tiktok.com/docs/en/tiktok-api-v2-video-list)

## Ejemplo de análisis con pandas

    import pandas as pd

    df = pd.read_csv("data/estadisticas.csv")
    observaciones = df[df["tipo"] != "estado"].copy()
    observaciones["valor"] = pd.to_numeric(observaciones["valor"])
    descargas = observaciones[
        (observaciones["plataforma"] == "moniverso") &
        (observaciones["metrica"] == "descargas")
    ]
    totales = descargas.groupby("fecha_utc")["valor"].sum()
    print(totales)
    print(totales.diff())
