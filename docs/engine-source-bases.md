# Bases de los parches de engine

## Zen 1.26b y Firefox 162.0

La [etiqueta estable 1.26b](https://github.com/zen-browser/desktop/releases/tag/1.26b)
corresponde a `a9b6d24f890de22ec0ea6b547d278431a2c02ed1`. La integración
parte de Umbral `5192260cf`, cuya base común con Zen es `1.23.4b`.
`surfer.json` selecciona Firefox 162.0 (build 1). La importación en un árbol
nuevo con la marca `release` aplicó los 311 parches Git de esa revisión. El
candidato local 1.0.4 usa 318 parches sobre la misma base, todos comprobados
en una importación nueva. Uno se aplica solo al lanzador de Mochitest para
mantener las pruebas de interfaz sin conexiones externas. La extensión
firmada sigue incluida en los paquetes de Umbral y se comprueba por separado.
Los parches de marca y de actualización se aplican
después de la preparación interna de Surfer.

Firefox 162 eliminó los antiguos archivos `search.js`, `privacy.js` y
`privacy.inc.xhtml` de Preferencias. El código de SearXNG se carga desde
`zen-settings.js` junto con la configuración de IA local. Los controles de
contraseñas se integran en `config/passwords-autofill.mjs`.

## Historial de Firefox 158.0.1

`surfer.json` fijaba el producto base en Firefox `158.0.1` (`candidateBuild: 1`).
El árbol fuente limpio correspondiente está representado en el repositorio de
engine por el commit `3d098c88f09123d85d962d59e6c3e4a6aada214f`, titulado
`Firefox 158.0.1`.

En esa revisión el motor de trabajo tenía como `HEAD` el commit
`4638bf34feb43dd2e374f481dce33920aa5a0591`, hijo directo de esa base. Ese
commit añadía accesos directos a la página de inicio y la integración inicial de
IA local. Aunque ambas copias indicaban `158.0.1`, aquel árbol de trabajo ya
incluía cambios sobre la base limpia fijada en `surfer.json`. La importación
conservó ese `HEAD` y los cambios locales pendientes.

Los parches persistentes de `browser-box.inc.xhtml`, `preferences.js`,
`preferences.xhtml` y `config/account-sync.mjs` se consolidaron contra la base
`3d098c88…`. Incluyen la barra lateral opcional de IA local y conservan la
limpieza aprobada de General. La regeneración se comprobó en un árbol hermano
construido desde esa base, así que esos parches no dependen del commit local
posterior. Surfer aplicó los 285 parches de Git. La importación completa se
repitió y los SHA-256 de los 484 082 archivos de engine coincidieron entre
pasadas (cero diferencias). `npm run import` también
ejecuta el sincronizador Fluent inglés y lleva los catálogos españoles de
Preferencias y bienvenida a las rutas que usa el merge de locales. Estos pasos
actualizan los recursos `zen*` propios y conservan los recursos base de Firefox.
Surfer avisó que existe
Firefox `159.0.1` más reciente; no se actualizó la versión fijada.
