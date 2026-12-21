# EPEtacular

Analizador de facturas de luz de la Empresa Provincial de la Energía de Santa Fe. [Abrir EPEtacular](https://matiaspalomeque.github.io/epetacular/).

Los PDF se procesan en el navegador. No hay cuentas, servidor de facturas, servicios de IA ni telemetría. La aplicación distribuye el lector de PDF, las fuentes y los datos del IPC con el resto de los recursos estáticos.

## Uso

Arrastrá los PDF digitales, elegilos desde tu dispositivo o cargá los datos a mano. También podés explorar un ejemplo de 16 facturas ficticias. Al importar una factura propia, el ejemplo se cierra. Los cambios que hagas en las facturas de ejemplo se descartan al salir.

- **Resumen** compara la última factura del rango con el bimestre anterior o con el mismo bimestre del año previo. La fecha de emisión determina el filtro de fechas y el índice de inflación. El bimestre impreso determina las comparaciones.
- **Consumo** muestra kWh por bimestre, promedios diarios, estacionalidad y una proyección orientativa a 60 días. El promedio diario divide los kWh por el total de días de las facturas con ambas lecturas. La proyección usa las últimas dos o tres facturas válidas. Se señala una diferencia de al menos 30 % frente a la mediana de tres o más lecturas diarias previas.
- **Costos** muestra importes, precio final por kWh, tarifas efectivas por tramo e impuestos. El simulador toma los precios y el cargo fijo de una factura verificada. Conserva las bonificaciones por su importe original y aproxima cada impuesto en proporción al básico. Solo estima consumos dentro de los tramos observados. Los resultados están en pesos originales de la factura de referencia.
- **Facturas** permite revisar todas las lecturas, corregir datos o quitar comprobantes. Los cambios recalculan los resultados. Si faltan números de suministro, asigná uno a cada domicilio antes de comparar.

Los gráficos se pueden consultar como tablas. **Exportar** descarga CSV o XLSX para el suministro, rango y ajuste de IPC seleccionados. Las tarifas impresas y las efectivas tienen columnas separadas, al igual que cada bonificación. Excel conserva ceros iniciales en los identificadores al abrir el XLSX.

## Calidad de las lecturas

El lector necesita texto seleccionable. Para un escaneo, usá la carga manual. La verificación concilia el consumo con los tramos y compara los importes facturados con una tolerancia de un centavo. Si el precio por kWh tiene cuatro o más decimales, también contempla el redondeo del último decimal impreso al multiplicarlo por el consumo del tramo. Esto no certifica que la distribuidora haya aplicado la tarifa correcta.

La **tarifa efectiva** es el importe facturado en un tramo dividido por sus kWh. Si al menos dos tramos tienen consumo y todos difieren de la tarifa impresa por el mismo importe por kWh o el mismo porcentaje, el lector comprueba que ese ajuste explique cada cargo redondeado a centavos. Si el resto de la factura también cierra, queda verificada con un aviso en **Facturas** y el simulador usa las tarifas efectivas. Una diferencia aislada fuera de tolerancia queda en **Revisar**.

La **Bonificación por Demanda no Abastecida** se resta de la suma del cargo fijo y los tramos para obtener el básico. Podés agregar otras bonificaciones o corregirlas en **Facturas**.

La indicación **Consumo estimado por EPE** incluye el consumo facturado según promedio anual. La factura puede quedar **Verificada** si los datos leídos coinciden entre sí. En CSV y Excel, la columna **Consumo estimado por EPE** muestra «Sí» o «No» y queda en blanco si el dato no está disponible.

| Estado | Tratamiento |
| --- | --- |
| Verificada | Las cantidades y los importes leídos cierran entre sí. |
| Revisar | Se conservan los datos disponibles y se muestran las diferencias. Un dato faltante se distingue del cero. |
| Inválida | Sin fecha de emisión o total válido, la factura no participa del análisis. |

Los PDF idénticos se reconocen aunque cambie el nombre. Si tenés facturas guardadas con una versión anterior, volvé a importar el mismo PDF para recuperar bonificaciones o marcas de consumo estimado antes omitidas. Se respetan las ediciones manuales. Las copias con los mismos datos se omiten. Si hay comprobantes distintos del mismo suministro y bimestre, ambos quedan fuera hasta resolver el conflicto en **Facturas**.

El gráfico de variaciones calcula el efecto del cambio de consumo al costo variable medio anterior. El efecto del costo medio se calcula con el consumo actual e incluye el cambio de tramos. Se separan el cargo fijo, las bonificaciones, los impuestos identificados y la diferencia sin clasificar. Si faltan datos, se muestran solo los componentes que se pueden calcular.

## Privacidad e historial

El historial está desactivado de forma predeterminada. Si lo activás, IndexedDB guarda los datos estructurados, números de suministro y comprobante, y una huella local para detectar copias. No se guardan los PDF, el texto original ni los nombres de archivo. Desactivar el historial elimina la copia persistente. **Limpiar todo** elimina los registros de todos los suministros, incluida la copia local.

Después de una primera carga completa en HTTPS o localhost, el service worker de producción conserva los recursos de la aplicación y del lector para trabajar sin conexión. El caché contiene únicamente recursos de la aplicación.

## Desarrollo

Requiere Node.js 24 o posterior y npm.

```sh
npm ci
npm run dev
```

Para verificar el proyecto y probar la compilación de producción, ejecutá los siguientes comandos.

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
npm run preview
```

La aplicación usa React, TypeScript estricto, Vite, PDF.js y gráficos SVG y CSS. `src/parser.ts` interpreta el texto, `src/library.ts` gestiona el historial y los conflictos, y `src/analytics.ts` calcula las métricas sin depender del navegador. Los importes se expresan en centavos y los precios por tramo en pesos por kWh. Las pruebas generan PDF sintéticos en memoria. No incluyas comprobantes personales en el repositorio.

## IPC y publicación

`npm run update:cpi` descarga el [CSV oficial del INDEC](https://www.indec.gob.ar/ftp/cuadros/economia/serie_ipc_divisiones.csv) y guarda en `public/cpi.json` el nivel general nacional (código `0`, región `Nacional`, columna `Indice_IPC`, base diciembre de 2016 = 100). Conserva la precisión publicada por el INDEC y valida la continuidad desde enero de 2021, los valores y el histórico antes de escribir.

Si el CSV falla, está incompleto o queda atrasado respecto del archivo guardado, el comando consulta [datos.gob.ar](https://apis.datos.gob.ar/series/api/series/?ids=148.3_INIVELNAL_DICI_M_26&limit=1000&sort=asc). El respaldo solo agrega meses nuevos. Cuando vuelve a estar disponible el CSV, el comando recupera la precisión del INDEC aunque no haya meses nuevos. La comparación admite diferencias de redondeo a tres decimales entre las fuentes. Si ambas fallan, la ejecución local termina con error y conserva el archivo.

El ajuste multiplica cada importe por el índice más reciente y lo divide por el del mes de emisión. Si falta algún índice del rango, todos los importes permanecen nominales.

GitHub Pages debe usar **GitHub Actions** como origen de publicación. El flujo de `.github/workflows/pages.yml` verifica los pull requests y publica `dist/` después de las pruebas en cada push a `main` y en las ejecuciones manuales de esa rama. Los martes y viernes a las 07:45 de Argentina también revisa el IPC. Si la serie sigue igual, la ejecución programada omite la publicación.

Cuando cambia el IPC, el flujo guarda únicamente `public/cpi.json` en un commit en `main` con el autor del último cambio de ese archivo. Usa el `GITHUB_TOKEN` del repositorio para que el push no dispare otra ejecución y publica la compilación ya verificada en el mismo flujo. Si `main` avanzó durante las pruebas, descarta la compilación anterior.

El actualizador recupera primero la última serie publicada. Si fallan ambas fuentes, mantiene la última serie válida recuperada. Si tampoco se puede recuperar la serie publicada, cancela el despliegue. La primera publicación puede usar el archivo incluido en el repositorio cuando todavía no existe un IPC publicado.

La tipografía [Poppins](https://github.com/google/fonts/tree/main/ofl/poppins) se incluye bajo su [licencia SIL Open Font License](public/fonts/OFL.txt).
