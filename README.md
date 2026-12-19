# EPEtacular

**Analizador de facturas de luz de la EPE (Empresa Provincial de la Energía de Santa Fe)**

https://matiaspalomeque.github.io/epetacular/

---

## ¿Qué es?

EPEtacular es una herramienta web que te permite analizar tus facturas de luz de la EPE de manera visual e interactiva. Subís tus PDFs y obtenés un dashboard con gráficos de consumo, costos e impuestos a lo largo del tiempo.

**Todo el procesamiento ocurre en tu navegador. Tus facturas nunca salen de tu dispositivo.**

## ¿Cómo se usa?

1. Ingresá a [matiaspalomeque.github.io/epetacular](https://matiaspalomeque.github.io/epetacular/)
2. Arrastrá o seleccioná tus facturas en PDF de la EPE
3. Hacé clic en **"Generar Dashboard"**
4. Explorá los gráficos

## ¿Qué muestra el dashboard?

- Consumo en kWh por bimestre
- Total facturado por bimestre
- Costo por kWh
- Consumo diario promedio
- Evolución de tarifas por tramo (Primeros, Segundos, Terceros, Últimos kWh)
- Composición de la factura: importe básico vs impuestos
- Desglose de impuestos (IVA, C.A.P., Ley 7797, etc.)

## Ajuste por inflación

El dashboard incluye un toggle para ver los valores **ajustados por inflación** usando el IPC (Índice de Precios al Consumidor) del INDEC. Esto permite comparar cuánto pagaste realmente en cada período, en pesos del último mes disponible. Si falta el IPC de alguna factura, se informa qué meses faltan y se mantienen los valores nominales.

El [workflow de IPC](.github/workflows/update-cpi.yml) consulta la serie los martes y viernes a las 07:45 de Argentina. Si cambian los datos, ejecuta las pruebas antes de guardar el nuevo `js/cpi.js` en `main` y solicitar la publicación en GitHub Pages. También se puede ejecutar manualmente desde **Actions → Update CPI**.

Para actualizar el IPC localmente, ejecutá `npm run update:cpi` o `node scripts/update-cpi.js` con Node.js 24. El script guarda en `js/cpi.js` el nivel general nacional del [CSV oficial del INDEC](https://www.indec.gob.ar/ftp/cuadros/economia/serie_ipc_divisiones.csv) con la precisión publicada. Valida los valores y la continuidad desde enero de 2021.

Si el CSV falla, está incompleto o queda atrasado frente al histórico local, el script consulta [datos.gob.ar](https://apis.datos.gob.ar/series/api/series/?ids=148.3_INIVELNAL_DICI_M_26&limit=1000&sort=asc). El respaldo solo agrega meses nuevos. Cuando vuelve el CSV, el script recupera la precisión del INDEC. Si fallan ambas fuentes, conserva el archivo y termina con error.

## Desarrollo

Para ejecutar localmente, serví la carpeta con un servidor estático (por ejemplo, `python3 -m http.server 8000 --bind 127.0.0.1`) y abrí `http://127.0.0.1:8000`.

Al verificar cambios en el navegador, probá generar el dashboard varias veces, limpiar durante el procesamiento, cargar una factura sin importe total, combinar facturas con y sin consumo, alternar el ajuste de IPC y abrir/cerrar la ayuda usando teclado. El botón «Limpiar Todo» cancela el procesamiento; agregar o quitar archivos queda deshabilitado mientras se procesa el lote.

## Tecnologías

- HTML, CSS y JavaScript vanilla (sin frameworks)
- [PDF.js](https://mozilla.github.io/pdf.js/) para leer los PDFs
- [Chart.js](https://www.chartjs.org/) para los gráficos
- IPC del INDEC, con datos.gob.ar como respaldo
