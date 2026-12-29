# Producción, catálogo y materiales

Base de conocimiento del módulo de catálogo (modelos y variantes), materias primas y producción (fichas técnicas, órdenes, talleres, calidad, costos y liquidación de talleres). Los nombres entre «» son textos exactos de la pantalla.

## Conceptos básicos

- **Modelo**: un producto comercial (p. ej. «Body manga larga»). Tiene código, escala de talles y acabados. Genera automáticamente sus **variantes** (una por combinación talle × acabado), cada una con SKU, código de barras y stock propios.
- **Material**: materia prima o insumo (telas, hilos, avíos, packaging). Se usa en las fichas técnicas y tiene stock propio.
- **Ficha técnica**: lista de materiales de un modelo con consumo por prenda (por talle si hace falta), merma y recorrido de etapas. Es versionada.
- **Orden de producción (OP)**: numeración `OP-00001`. Indica qué modelo y cuántas prendas por talle y acabado fabricar.
- **Envío a taller**: numeración `ET-000001`. **Ingreso de producción**: `IP-000001`. **Liquidación de taller**: `LT-000001`.
- Cada **taller** (tercero con rol Taller) tiene un depósito virtual propio («Taller <razón social>», código `TALLER-<código>`), que se crea solo al darlo de alta en Terceros. Lo que se le envía queda como stock en ese depósito.

## Permisos del módulo

| Permiso | Para qué |
|---|---|
| `catalog.view` / `catalog.create` / `catalog.edit` | Ver / crear / editar modelos y variantes |
| `materials.view` / `materials.create` / `materials.edit` | Ver / crear / editar materias primas |
| `production.view` | Ver tablero y órdenes de producción, configuración (lectura) |
| `production.plan` | Crear, liberar, cerrar y cancelar órdenes |
| `production.materials` | Entregar y devolver materiales, «Consumir según ficha», registrar devolución del taller |
| `production.report` | Informar avances (Mis tareas, pestaña Etapas) |
| `production.qc` | Registrar ingresos con control de calidad |
| `production.workshop` | Enviar a talleres y registrar faltantes en taller |
| `production.settle` | Liquidar talleres |
| `techsheets.view` / `techsheets.edit` | Ver / crear y activar versiones de fichas técnicas |
| `settings.production` | Configurar etapas, motivos de falla y tarifas de taller |
| `settings.master.manage` | Configuración general: talles, acabados, categorías, temporadas y colecciones, unidades |
| `costs.view` | Ver costos (pestaña Costos de la OP, costo estimado de la ficha, último costo de materiales) |
| `purchasing.order` | Botón «Pedir faltantes a Compras» de una OP |

Roles predefinidos relevantes: **Producción** (casi todo producción, fichas, config. de producción, costos, `purchasing.order`; no liquida talleres: eso lo hace Dirección), **Depósito** (materiales, calidad, talleres; no planifica), **Operario de planta** (solo `production.view` y `production.report`), **Administración** (todo menos producción y fichas técnicas: no ve ni liquida órdenes ni talleres; tampoco administra usuarios ni roles), **Compras** (materiales y ve producción y fichas). Si a alguien no le aparece un botón, casi siempre es porque le falta el permiso correspondiente.

---

## Temporadas, colecciones, talles y acabados (Configuración)

- **Ruta**: `/configuracion` (menú Administración → «Configuración»). **Permiso**: `settings.master.manage`.
- Pestañas relevantes: «Talles», «Acabados», «Categorías», «Temporadas y colecciones», «Unidades».
- Solo se pueden **agregar** registros (botón «Agregar»); esta pantalla no tiene edición ni borrado.

### Cómo crear una temporada y una colección
1. Andá a «Configuración» → pestaña «Temporadas y colecciones».
2. En la primera tarjeta completá «Temporada» (p. ej. «Primavera-Verano 2027») y «Año», y tocá «Agregar».
3. En la segunda tarjeta completá «Colección», elegí la «Temporada» y tocá «Agregar».
4. La colección queda disponible en el campo «Colección» del modelo (se muestra como «Colección · Temporada»).

### Cómo crear una escala de talles
Pestaña «Talles»: «Nombre de la escala» y «Talles (en orden, separados por coma)», p. ej. `RN, 0-3, 3-6, 6-9, 9-12`. «Agregar».

### Cómo crear un acabado
Pestaña «Acabados»: «Código» (se usa en el SKU, ej. LIS / EST) y «Nombre» (ej. «Liso», «Estampado»). «Agregar». La empresa trabaja con **Liso** y **Estampado**; se pueden sumar otros (bordado, sublimado).

### Categorías
Pestaña «Categorías»: «Nombre» y «Para» (Productos / Materiales / Gastos). Las de Productos se usan en modelos; las de Materiales, en materiales.

---

## Modelos (catálogo)

- **Ruta**: `/catalogo` (menú Catálogo → «Modelos»). **Permiso**: `catalog.view`; crear `catalog.create`; editar `catalog.edit`.
- Listado con columnas «Código», «Modelo», «Categoría», «Colección», «Variantes», «Físico», «Disponible», «Estado». Búsqueda «Buscar por código o nombre…». Filtros «Todas las categorías» y estado: «Activos y borradores» (por defecto, oculta discontinuados), «Activos», «Borradores», «Discontinuados».
- Estados de un modelo: **Borrador**, **Activo**, **Discontinuado**. Solo los modelos **Activos** aparecen al crear una orden de producción.
- Botón «Nuevo modelo».

### Cómo crear un modelo con sus variantes
1. «Modelos» → «Nuevo modelo» (ruta `/catalogo/nuevo`).
2. Completá «Código del modelo» (se pasa a mayúsculas; es el prefijo del SKU, p. ej. `BODY-ML`), «Nombre comercial», «Categoría» (opcional), «Colección» (opcional), «Material principal» (texto descriptivo; la ficha técnica real se arma en Producción), «Estado» («Activo» o «Borrador») y «Descripción».
3. Elegí la «Escala de talles». Aparecen los «Talles a generar»: por defecto están todos seleccionados; tocá un talle para excluirlo.
4. En «Acabados» marcá uno o más acabados (obligatorio: «Elegí al menos un acabado», que en pantalla es «acabado»).
5. La pantalla muestra «Se van a generar N variantes (talles × acabados)».
6. «Crear modelo». Aviso: «Modelo creado con N variantes.» y te lleva al detalle.

### SKU y código de barras
- El SKU de cada variante se arma con el patrón `{MODELO}-{ACABADO}-{TALLE}` usando el código del modelo, el **código** del acabado y el código del talle; se normaliza a mayúsculas, sin acentos, y cualquier carácter que no sea letra o número se reemplaza por guion.
- El código de barras es un EAN-13 interno generado automáticamente (empieza con `200`).
- El nombre de cada variante es «<nombre del modelo> <acabado> <talle>».
- El código del modelo y la escala de talles **no se pueden cambiar** después de crearlo (la edición no los incluye).

### Detalle del modelo
- **Ruta**: `/catalogo/<id>`.
- Grilla talle × acabado con vistas (pestañas): «Disponible», «Físico», «Reservado», «SKU», «Código de barras». Selector de depósito («Todos los depósitos» o uno). En «Disponible», la celda se resalta si está por debajo del stock mínimo. Cada número lleva al stock/kardex de la variante.
- «Editar datos» (`catalog.edit`): «Nombre», «Estado» (Activo / Borrador / Discontinuado), «Categoría», «Colección», «Material principal» → «Guardar». Cambiar el nombre renombra las variantes; los SKU y códigos de barras no cambian.
- «Editar stock mínimo» → grilla editable (se puede pegar desde Excel) → «Guardar mínimos». El mínimo dispara la alerta de stock crítico.
- «Activar o desactivar variantes»: un checkbox por SKU. Una variante inactiva no se ofrece en pedidos ni producción, pero conserva su historial.
- «Agregar acabados»: elegí los acabados que el modelo todavía no tiene y tocá «Generar N variantes». Crea las combinaciones con todos los talles actuales del modelo; no duplica las existentes.
- La pantalla no permite agregar talles nuevos a un modelo ya creado ni editar el código de barras a mano.

### Errores frecuentes en catálogo
- «Otro usuario modificó el modelo. Recargá.» → alguien guardó cambios mientras editabas; recargá la página y volvé a editar.
- «Los talles elegidos no pertenecen a la escala.» / «Hay acabados inexistentes.» (acabados)
- «Falta configurar la unidad "un" (unidades).» → debe existir una unidad con código `un` (Configuración → «Unidades»).
- «Ya existe un registro con ese valor (…)» → código o SKU repetido (por ejemplo, otro modelo con el mismo código).

**Importante**: si agregás un acabado a un modelo que ya tiene ficha técnica con líneas «Según el acabado (liso / estampado)», tenés que crear una nueva versión de la ficha indicando el material para ese acabado; si no, al liberar una orden con ese acabado aparece «La ficha técnica no indica qué material usar para el acabado X.»

---

## Materiales (materias primas e insumos)

- **Ruta**: `/materiales` (menú Catálogo → «Materiales»). **Permiso**: `materials.view`; crear `materials.create`; editar `materials.edit`.
- Listado «Materias primas e insumos»: columnas «Código», «Descripción», «Categoría», «Unidad», «Mínimo», «Lotes» (badge «Por partida»), y «Último costo» (solo con `costs.view`). Búsqueda por código, descripción o código de barras exacto. Filtro por categoría de materiales. Solo muestra materiales activos.
- El stock y el kardex de un material se consultan desde Stock (botón «Ver stock y kardex» en el detalle).

### Cómo crear un material
1. «Materiales» → «Nuevo material» (`/materiales/nuevo`).
2. Campos: «Código» (se guarda en mayúsculas, ej. `TELA-INTERLOCK-BLA`), «Descripción», «Categoría», «Proveedor habitual», «Unidad de stock» (obligatoria: en esta unidad se lleva el stock y el costo), «Unidad de compra» (opcional; «Igual a la de stock» por defecto), «Stock mínimo», «Cantidad de reposición sugerida», «Código de barras», casilla «Controlar por lote / partida (recomendado en telas)».
3. Si la unidad de stock es de longitud (p. ej. metros), aparece «Datos de tela (opcionales)»: «Ancho (cm)», «Gramaje (g/m²)», «Composición», «Acabado (telas)».
4. «Crear material». Aviso «Material creado.»

### Editar un material
En `/materiales/<id>`, con `materials.edit`, el mismo formulario y «Guardar cambios». Sin ese permiso se ve «Solo lectura.».
- Error: «No se puede cambiar la unidad base de un material con movimientos de stock.» → la unidad de stock queda fija una vez que el material tuvo movimientos.

### Reglas útiles
- Los materiales cuya unidad de stock es de tipo «Unidades» (broches, etiquetas, etc.) se redondean **hacia arriba** al calcular los requerimientos de una orden y los consumos según ficha.
- El costo que usa producción es el **costo promedio** del material en el depósito de materiales; si es cero, usa el «último costo» del material.

---

## Fichas técnicas

- **Ruta**: `/produccion/fichas` (menú Producción → «Fichas técnicas»), detalle en `/produccion/fichas/<id del modelo>`. **Permiso**: `techsheets.view`; editar/activar `techsheets.edit`.
- El listado muestra los modelos (no discontinuados) con «Ver ficha →».
- Versiones: cada ficha tiene versiones con estado **borrador**, **vigente** (activa) o **archivada**, que se ven como etiquetas `vN · vigente/borrador/archivada`. Una versión vigente no se modifica: para cambiarla se crea una versión nueva. Solo puede haber un borrador a la vez.
- Si no hay versión vigente, el encabezado dice «Sin versión activa: no se pueden liberar órdenes de este modelo.»
- Las órdenes ya liberadas conservan la versión con la que se liberaron; activar una versión nueva no las cambia.

### Cómo cargar (o modificar) una ficha técnica
1. Entrá a la ficha del modelo. Tocá «Cargar ficha» (si no tiene ninguna), «Nueva versión» (si hay una vigente; se precarga con su contenido) o «Editar borrador» (si ya hay un borrador).
2. Tocá «Agregar material» por cada línea. En cada línea:
   - Tipo: «Material fijo» (elegís un material) o «Según el acabado (liso / estampado)» (elegís un material para cada acabado del modelo, p. ej. tela lisa para la prenda lisa y tela estampada para la estampada).
   - «Consumo base»: consumo por prenda en la **unidad de stock** del material.
   - Una columna por talle: consumo específico de ese talle; si queda vacía, usa el consumo base.
   - «Merma %»: entre 0 y 99. El consumo real por prenda = consumo × (1 + merma/100).
   - Ícono de papelera para quitar la línea.
3. «Recorrido de etapas»: con «Agregar etapa…» armás el orden de etapas; flechas para subir/bajar y papelera para quitar. Si no se define ninguna, la orden usa **todas las etapas activas** («Todas las etapas activas.»).
4. «Instrucciones»: texto libre (generales de la prenda).
5. «Instructivo de cada etapa»: un cuadro de texto por cada etapa del recorrido (p. ej. Corte: «Encimar 20 capas, tizar por molde…»). Es lo que lee el personal en el taller cuando no está la encargada. Las etapas sin texto no se imprimen.
6. «Guardar borrador» (o «Descartar cambios»). Aviso «Borrador guardado.»
7. «Activar vN» para que pase a ser la vigente. Aviso «Versión N activa. Las órdenes ya liberadas conservan su versión.» La anterior queda archivada.

### Instructivo en PDF (para llevar al taller)
- En la ficha (versión vigente) el encabezado tiene el botón **«PDF»** (instructivo) y, en el celular, «Compartir» (WhatsApp, etc.). Incluye los materiales por prenda con el consumo por talle y la merma, las instrucciones generales, los minutos de confección y el instructivo de cada etapa, con línea de firma.
- En una orden de producción, pestaña **«Etapas»**: cada etapa tiene su instructivo en PDF (solo esa etapa, con la curva de la orden: talle × acabado) y arriba está el **instructivo completo** de la orden. Usa la versión de la ficha con la que se liberó la orden.
- En **«Mis tareas»** cada tarea tiene el PDF de su etapa, así el operario lo descarga desde el celular.
- Lo puede descargar cualquiera con permiso para ver producción (`production.view`), también los operarios.

### Costo estimado de la ficha
Con `costs.view` se ve «Costo estimado por prenda (versión vigente)» por SKU, a costo promedio actual. Columnas: «Materiales», «Total en planta» (materiales + corte + mano de obra propia), «Comisión» del vendedor, «Costo final» (total en planta + comisión), «Precio lista» (neto de IVA) y «Margen» (precio − costo final; en rojo si da pérdida). Si algún material no tiene costo: «Hay materiales sin costo cargado: el estimado está incompleto.»
- **Comisión en el costo**: se calcula sobre el precio de la lista de precios por defecto (o la primera lista mayorista activa) con el % de comisión más alto de los vendedores activos (10 % si no hay vendedores configurados). Si el modelo no tiene precio en esa lista, la comisión y el margen quedan en «—».

### Errores al guardar o activar la ficha
- «La ficha necesita al menos un material» / «Elegí el material» / «Indicá el material para cada acabado de prenda» / «La merma debe estar entre 0 y 99 %».
- «La ficha usa artículos que no son materias primas.» → solo se pueden usar materiales dados de alta en Materiales.
- «Hay consumos por talle para talles de otra escala.» / «Hay etapas inexistentes.»
- «No hay un borrador de ficha para activar.» → primero guardá un borrador.
- «La ficha no tiene materiales.»
- «Falta indicar el material para: <acabados>.» → en una línea «Según el acabado (liso / estampado)» falta asignar material a algún acabado del modelo.

---

## Configuración de producción

- **Ruta**: `/produccion/configuracion` (menú Administración → «Config. de producción»). **Permiso**: `settings.production` (lectura con `production.view`).
- Pestañas: «Tarifas de talleres», «Etapas», «Motivos de falla», «Costos».

### Costos de producción: mano de obra por minuto, corte y talleres
- Configuración de producción → pestaña **«Costos»**: «Mano de obra propia: $ por minuto» (sueldos y cargas del personal de confección ÷ minutos trabajados en el mes) y «Gastos indirectos por prenda ($)» (luz, alquiler del taller…) → «Guardar».
- En cada **ficha técnica**, cuadro «Mano de obra y corte»: «Minutos de mano de obra por prenda» (confección en el taller propio) y «Costo de corte por prenda ($)». Se guardan con la versión de la ficha.
- **Costo por prenda** = materiales + corte + minutos × $/minuto (trabajo propio: confección en planta, planchado, terminación, empaque) + gastos indirectos. Si la confección la hace un taller externo, la ficha lo tiene como una línea de insumo marcada **«Es la confección de un taller externo»** (por ejemplo «M.O. Externa …» o «Taller Externo …»).
- La ficha muestra el desglose: corte, mano de obra propia, el % de comisión del vendedor y las tarifas vigentes de cada taller para comparar, y por variante «Materiales», «Total en planta», «Comisión», «Costo final», «Precio lista» y «Margen».
- En la orden, pestaña «Costos»: columnas Materiales, **Corte**, **Mano de obra**, Talleres, Indirectos, Total, Unidades y Costo unitario.
  - **Estimado** (al liberar): materiales + corte + mano de obra propia de todas las prendas planificadas (como si se cosieran en planta) + indirectos.
  - **Real** (al cerrar): materiales consumidos + corte de **todas** las prendas ingresadas (también las de descarte, porque se cortaron igual) + mano de obra propia (minutos de la ficha) de todas las prendas + precio del taller × prendas aprobadas y de segunda **recibidas de talleres** + indirectos. Se reparte sobre las unidades buenas (aprobadas + segunda): las falladas cargan el costo.
  - **Cómo se refleja el taller**: el precio por prenda del envío entra al costo real cuando se reciben las prendas y **reemplaza la línea de confección de taller de la ficha** (los insumos marcados «Es la confección de un taller externo» no se consumen en esas prendas), así no se cuenta dos veces. Si la orden no pasa por un envío a taller, esa línea de la ficha se consume como cualquier servicio. Los descuentos de la liquidación al taller no cambian el costo de la orden.

### Cómo cargar la tarifa de un taller
1. Pestaña «Tarifas de talleres».
2. Elegí «Taller», «Modelo», «Precio por prenda ($)» y «Vigente desde». «Agregar tarifa».
3. Una tarifa nueva no pisa la anterior: queda el historial y cada recepción usa la tarifa vigente a la fecha en que se recibe.
- Error «El tercero elegido no es un taller.»
- Lo habitual es no cargarla acá: el precio por prenda se carga en el envío al taller y queda guardado como tarifa vigente (se precarga en el próximo envío y en la liquidación). Solo envíos viejos sin precio usan la tarifa vigente al recibir.

### Etapas
Campos «Código», «Nombre», «Orden», casilla «La hace un taller» y «Guardar etapa». Si guardás con un código que ya existe, se actualizan nombre, orden y la marca de taller. Las etapas marcadas como de taller muestran «Taller externo». No hay opción para borrar etapas desde la pantalla.

### Motivos de falla
Campo «Motivo» y «Agregar». Se usan al informar prendas con falla y en el control de calidad.

---

## Tablero de producción

- **Ruta**: `/produccion` (menú Producción → «Tablero»). **Permiso**: `production.view`.
- Indicadores: «Borrador» (para planificar), «Liberada» (materiales reservados), «En curso», «Terminada» (listas para cerrar), «Atrasadas».
- Paneles: «Órdenes atrasadas» (liberadas o en curso con fecha de entrega vencida), «Materiales faltantes» (por orden y material, lo que falta después de lo reservado y lo disponible), «Trabajo en talleres» (envíos abiertos con prendas pendientes, fecha esperada y «demorado» si se pasó). Link «Ver todas las órdenes».
- Además, el centro de Alertas puede avisar de faltantes de materiales en órdenes y de órdenes atrasadas.

---

## Órdenes de producción (listado)

- **Ruta**: `/produccion/ordenes`. **Permiso**: `production.view`; «Nueva orden» requiere `production.plan`.
- Columnas: «Orden», «Modelo», «Avance» (ingresadas / planificadas), «Prioridad», «Entrega» (marca «atrasada»), «Estado». Búsqueda por número de orden. Filtro de estado: «Activas» (Liberada, En curso y Terminada; es el filtro por defecto), «Borradores», «Cerradas», «Canceladas», «Todas».

### Estados de una orden y transiciones
| Estado (pantalla) | Código | Significado |
|---|---|---|
| Borrador | DRAFT | Recién creada; no reserva nada |
| Liberada | RELEASED | Ficha congelada, materiales calculados y reservados, recorrido de etapas creado |
| En curso | IN_PROGRESS | Ya se entregaron materiales, se envió a taller, se informó avance o se ingresaron prendas |
| Terminada | COMPLETED | Se ingresó (aprobadas + segunda + descarte) todo lo planificado; lista para cerrar |
| Cerrada | CLOSED | Costo real calculado; reservas liberadas |
| Cancelada | CANCELLED | Anulada con motivo |

- Borrador → Liberada (botón «Liberar orden») o Cancelada.
- Liberada → En curso automáticamente con la primera entrega de materiales, envío a taller, avance o ingreso.
- En curso → Terminada automáticamente cuando se ingresó todo lo planificado.
- Liberada, En curso o Terminada → Cerrada (último paso de la guía: «Ingresar N a stock y cerrar» o «Cerrar y calcular costo»). Siempre tiene que haber prendas ingresadas.
- Borrador, Liberada o En curso → Cancelada («Cancelar»). Una orden Terminada no se puede cancelar; se cierra.
- Cerrada y Cancelada son finales. Error genérico de transición: «Una orden en estado X no puede pasar a Y.» y, para operaciones sobre órdenes no activas, «La orden está en estado X: no admite esta operación.»

### Cómo crear una orden de producción
1. «Órdenes» → «Nueva orden» (`/produccion/ordenes/nueva`).
2. «Modelo» (solo modelos activos).
3. «Materiales desde» (depósito de donde salen los materiales), «Ingresa producto terminado a» (depósito del producto terminado), «Segunda selección a» (opcional; «Sin segunda selección»; debe ser distinto del de producto terminado). Solo se listan depósitos propios activos (no de talleres).
4. «Inicio previsto», «Entrega comprometida», «Prioridad» (Alta / Normal / Baja), «Observaciones».
5. Cargá las cantidades en la grilla talle × acabado (en gris se ve el stock disponible de cada variante; se puede pegar desde Excel). Atajo: «Curva: prendas por talle y acabado» + «Aplicar a todos los talles» carga la misma cantidad en todas las celdas; después se corrige celda por celda («Vaciar» borra todo).
6. «Crear orden (N prendas)». Queda en **Borrador**: «Orden creada en borrador. Revisala y liberala para reservar materiales.»
- Errores: «Hay variantes que no pertenecen al modelo.», «La variante <SKU> está inactiva.», «La segunda selección debe ir a un depósito distinto del de producto terminado.», «Cargá al menos una cantidad».
- Si no elegís segunda selección, después no vas a poder ingresar prendas de segunda en esa orden (la columna queda deshabilitada).
- La pantalla de detalle no tiene edición de cantidades del borrador: si necesitás otras cantidades, cancelá el borrador y creá una orden nueva.

---

## Detalle de la orden

- **Ruta**: `/produccion/ordenes/<id>`. **Permiso**: `production.view`.
- Encabezado: «OP-xxxxx · Modelo», fecha de entrega, prioridad, depósitos («materiales de X → Y») y versión de ficha («ficha vN»). Badge de estado.
- Botones del encabezado (según estado y permisos): «Liberar orden» (Borrador, `production.plan`), «Pedir faltantes a Compras» (orden activa con faltantes, `purchasing.order`), «Cancelar» (Borrador, Liberada o En curso, `production.plan`).
- **Guía paso a paso** (arriba de las pestañas): una barra con los pasos «Liberar» → cada etapa del recorrido → «Ingreso a stock y cierre», con lo hecho tildado y el paso actual resaltado. Debajo muestra solo lo que falta hacer:
  - Borrador: «Liberar orden».
  - Etapa en curso: «Ahora: <etapa> (etapa N de M)», cuántas prendas llegan, y el botón «Terminar <etapa>» (abre el mismo formulario de OK / con falla de la pestaña Etapas). Si la etapa la hace un taller: «La hace un taller: ir a Talleres». El enlace «Terminar la orden ahora y saltear las etapas que faltan» (`production.plan`) pasa directo al último paso.
  - Último paso «Ingresar a stock y cerrar» (`production.plan`): tabla por talle con «Planificadas», «OK (a stock)», «Segunda» (si la orden tiene depósito de segunda), «Descarte» y «Motivo de la falla». Viene precargada: las fallas informadas en las etapas se reparten como descarte en proporción a cada talle (corregilas al talle real). El botón «Ingresar N a stock y cerrar» ingresa las OK al depósito de producto terminado, consume los materiales según la ficha, libera las reservas y calcula el costo real, todo en una sola operación. Si ya estaba todo ingresado, el botón es «Cerrar y calcular costo».
  - Cerrada: «Orden cerrada. Ingresaron N prendas a <depósito>», el costo real por prenda (con `costs.view`) y el enlace «Ver el stock».
- Pestañas: «Prendas», «Materiales», «Etapas», «Talleres (N)», «Ingresos y calidad (N)» y «Costos» (solo con `costs.view`). La guía alcanza para el caso habitual; las pestañas quedan para ingresos parciales, talleres y correcciones.

### Cómo liberar una orden (reserva de materiales)
1. En la orden en Borrador tocá «Liberar orden».
2. El sistema: toma la versión **vigente** de la ficha técnica y la congela en la orden; calcula los materiales requeridos (consumo por talle, con merma, con el material según el acabado de la prenda; los materiales por unidad se redondean hacia arriba); **reserva** en el depósito de materiales lo disponible de cada uno; crea el recorrido de etapas (las de la ficha o, si no definió, todas las activas) y calcula el **costo estimado**.
3. Aviso: «Orden liberada: ficha congelada y materiales reservados.»
- **Se puede liberar con faltante de materiales**: reserva lo que hay y el resto queda como faltante. Aparece el aviso «Faltan materiales: <SKU (cantidad)>…» y la columna «Faltante» de la pestaña Materiales.
- Error «El modelo no tiene una ficha técnica activa. Cargala y activala antes de liberar la orden.» → andá a Fichas técnicas, cargá y activá una versión.
- Error «La ficha técnica no indica qué material usar para el acabado X.» → creá una nueva versión de la ficha asignando material a ese acabado y activala.

### Cómo pedir los faltantes a Compras
Con faltantes, tocá «Pedir faltantes a Compras» (permiso `purchasing.order`). Se crea una solicitud de compra (origen Producción) con las cantidades que faltan (requerido pendiente − reservado − disponible libre), con fecha necesaria = inicio previsto de la orden y nota «Faltantes de OP-xxxxx». Aviso «Se creó la solicitud de compra <número>.» Si no falta nada: «La orden no tiene faltantes de materiales.» La solicitud sigue su circuito en Compras → «Solicitudes».

Cuando la compra se recibe, el material entra como stock **libre** al depósito de la recepción; no se reserva automáticamente para la orden, pero queda disponible para entregarlo a planta, enviarlo al taller o consumirlo con «Consumir según ficha» (siempre que se haya recibido en el depósito de materiales de la orden).

### Pestaña «Prendas»
Grilla con selector de vista «Planificado», «Aprobado (1ra)», «Pendiente» y totales «Planificadas · aprobadas · segunda · descarte». Muestra las observaciones.

### Pestaña «Materiales» (distribución de materiales de la orden)
Columnas por material: «Requerido» (según ficha), «Reservado» (reserva pendiente), «Entregado», «En taller» (en poder de talleres, de esta orden), «Consumido», «Devuelto», «Faltante», «Desvío». El nombre del material lleva a su stock.
- «Desvío»: con la orden terminada/cerrada/cancelada = consumido − requerido (negativo en verde = se usó menos; positivo en rojo = se usó más). En curso solo se muestra si ya se entregó más de lo requerido.
- Antes de liberar: «Los materiales se calculan al liberar la orden, a partir de la ficha técnica.»

### Cómo entregar materiales a planta (corte propio)
1. Pestaña «Materiales» → «Entregar a planta (corte propio)» (permiso `production.materials`, orden activa).
2. Se agrega la columna «Entregar», precargada con lo pendiente (requerido − entregado). Ajustá las cantidades (hasta 4 decimales).
3. «Confirmar entrega». Aviso «Materiales entregados a planta.»
- Descuenta del depósito de materiales (consumo de producción, toma primero la reserva de la orden y por FIFO) y lo registra como entregado y consumido.
- Si entregás más de lo previsto queda registrado como desvío.
- Si el material no alcanza: «Stock insuficiente de <SKU>: disponible X, se intenta descontar Y.» → registrá antes la recepción de la compra o entregá menos.
- La orden pasa a En curso si estaba Liberada.

### Cómo devolver sobrante de planta
«Devolver sobrante de planta» → columna «Devolver» → «Confirmar devolución». Reingresa al depósito de materiales al costo con el que salió. Aviso «Devolución registrada.» No se puede devolver más de lo consumido en planta: «Se devuelve más de lo entregado a planta.» Se permite también en órdenes Canceladas (por API); errores: «Ese material no se entregó para esta orden.», «La orden no admite devoluciones.»

### Pestaña «Etapas» e informe de avance
Lista el recorrido con estado de cada etapa: «Pendiente», «En curso», «Terminada», «Salteada», cantidades «ok» y «con falla», y el taller asignado si corresponde («Taller: …»).
Cada etapa muestra cuántas prendas le llegan: la primera, las **planificadas**; cada una de las siguientes, las que salieron **OK** de la anterior (ej.: Corte termina con 130 OK y 10 con falla → a Confección le llegan 130).
Con permiso `production.report` y la orden activa, cada etapa abierta tiene un botón: «Terminar etapa» (la primera abierta) o «Informar». Abre una ventana:
1. Arriba dice cuántas prendas llegaron (o las planificadas) y lo ya informado en esa etapa.
2. «Prendas OK» viene **precargado** con lo que falta informar de lo que llegó. Si todo salió bien, no se toca.
3. «Con falla»: al cargar fallas se **descuentan solas** de las OK (llegan 140, cargás 10 con falla → 130 OK). Aparece «Motivo de la falla» (obligatorio si hay motivos configurados).
4. Debajo, el control: «X OK + Y con falla = Z de N por informar» (avisa si es más de lo que llegó o si quedan sin informar).
5. Casilla «Terminar la etapa» (viene marcada; desmarcala para un avance parcial) → botón «Terminar etapa» o «Informar avance». Avisos «<Etapa> terminada.» o «Avance informado.»
- El avance es informativo: no mueve stock ni ingresa prendas. Las prendas entran al stock solo con el ingreso de calidad.
- **Corregir una etapa** (si te equivocaste, aunque ya esté terminada): botón «Corregir» en la etapa (aparece cuando tiene avances informados; permiso `production.report`, orden activa). Cargá las cantidades **correctas** de «Prendas OK» y «Con falla» (el total, no la diferencia), el «Motivo de la falla» si aumentan las fallas y el «Motivo de la corrección» (obligatorio, queda en la auditoría) → «Guardar corrección». Aviso «Etapa corregida.» La etapa siguiente pasa a recibir las nuevas OK. No mueve stock; si ya se registró el ingreso de calidad, eso no cambia. Error si no cambiaste nada: «Las cantidades son las mismas que ya estaban informadas.»

### Cómo informar avance desde «Mis tareas» (operarios)
- **Ruta**: `/produccion/tareas` (menú Producción → «Mis tareas»). **Permiso**: `production.report`. Pensada para celular; se actualiza sola cada minuto.
- Muestra una tarjeta por orden Liberada o En curso cuya **próxima etapa abierta** es interna (si la etapa está asignada a un taller no aparece), ordenadas por prioridad y fecha de entrega. Cada tarjeta muestra la etapa, el modelo, el número de orden, la entrega, «Urgente» si la prioridad es Alta y «hechas / planificadas».
1. Tocá la tarjeta.
2. Usá los contadores «Prendas OK» y «Con falla» (botones + y −, o escribí el número). Si hay fallas, elegí el «Motivo de la falla…».
3. «Informar» (requiere alguna cantidad) o «Informar y terminar etapa» (marca la etapa como terminada; entonces la orden pasa a mostrar la etapa siguiente).
- Si no hay tarjetas: «No hay tareas pendientes. Cuando se libere una orden, sus etapas internas aparecen acá.»
- Errores: «La etapa ya está cerrada.», «Informá alguna cantidad.», «La etapa no forma parte del recorrido de esta orden.», «Las cantidades no pueden ser negativas.»

### Cómo mandar prendas a un taller (el corte, con precio por prenda)
Lo habitual: el corte se hace en planta y al taller se le manda **solo el corte** para que devuelva la prenda terminada.
1. Pestaña «Talleres» → «Mandar prendas a un taller» (permiso `production.workshop`, orden activa). Desde la guía de la orden: «¿La confecciona un taller? Mandale las prendas». Si no hay talleres cargados aparece «Dar de alta un taller» (Terceros con rol Taller).
2. «Taller», «Precio por prenda ($)» (se precarga con el último precio de ese taller para el modelo) y «Fecha en que vuelve (opcional)».
3. «Prendas que le mandás para confeccionar»: grilla talle × acabado precargada con lo que falta mandar.
4. Opcional: tildá «También le mando insumos (avíos, etiquetas…) además del corte» para cargar insumos que viajan: se **transfieren** al depósito del taller y se descuentan de ahí al recibir las prendas.
5. «Mandar N prendas al taller». Aviso «Envío al taller registrado (remito generado).» con número `ET-…`. El precio queda guardado como tarifa vigente del taller para el modelo.
- La tela del corte **no** viaja como insumo: se descuenta del depósito de materiales según la ficha cuando el taller devuelve las prendas (aunque no haya stock: queda negativo y se costea con el último costo).
- Las etapas marcadas «La hace un taller» que no tenían taller quedan asignadas a este taller y en curso.
- Errores: «Se envían más prendas que las pendientes de enviar (N).», «Hay prendas que no son de esta orden.»; si viajan insumos: «El taller no tiene depósito asociado. Revisá que esté dado de alta como taller.»
- Cada envío se lista con el precio por prenda y «Prendas: X recibidas de Y enviadas · N en el taller» (o «N faltantes al cierre» si se cerró). La guía de la orden muestra «En el taller: <taller> tiene N prendas por devolver».

### Cómo recibir las prendas del taller
1. Pestaña «Talleres» → en el envío, «Recibir prendas» (permiso `production.qc`). Desde la guía: «Recibir prendas del taller».
2. Tabla por talle: «En el taller», «OK (a stock)», «Segunda» (si la orden tiene depósito de segunda), «Descarte» y «Motivo». Viene precargado con todo lo que está en el taller como OK; si vino alguna fallada pasala a «Descarte»; si todavía no devolvió todo, bajá las OK y el resto queda en el taller. Abajo se ve lo que hay que pagarle al taller.
3. «Confirmar recepción». Aviso «Recepción registrada: las prendas OK ya están en stock.»
- Las OK entran al depósito de producto terminado; la tela y los avíos se descuentan según la ficha (menos la línea de confección de taller, que la reemplaza el precio del envío); queda pendiente de liquidar al taller.
- Al cerrar la orden, el último paso de la guía no vuelve a pedir lo que está en el taller: avisa «Hay N prendas todavía en el taller: recibilas antes de cerrar». Si se cierra igual, quedan como faltantes del taller.

### Devolución o faltante de materiales del taller
Si quedan materiales de la orden en poder de talleres aparece «Materiales de esta orden en poder de talleres»:
- «Registrar devolución de <taller>» (permiso `production.materials`): cargá cantidades por material → «Confirmar». Vuelven al depósito de materiales. Aviso «Devolución del taller registrada.» Error: «Se devuelve más de lo que el taller tiene de esta orden (N).»
- «Registrar faltante» (requiere `production.materials` y `production.workshop`): cantidades + «Motivo del faltante» (mínimo 3 caracteres) → «Confirmar». Se da de baja del depósito del taller y se carga como consumo de la orden (suma al costo). Aviso «Faltante registrado.» Error: «La cantidad supera lo que el taller tiene de esta orden.»

### Cómo registrar el ingreso con control de calidad (interno o recibido del taller)
1. Pestaña «Ingresos y calidad» → «Registrar ingreso con control de calidad» (permiso `production.qc`, orden activa).
2. «Origen»: «Producción interna» o «Recepción de <taller> (ET-…)» (solo envíos abiertos; por defecto se preselecciona el primero abierto).
3. Por variante con pendiente: «Aprobadas», «Segunda», «Descarte» y «Motivo». «Pendiente» = lo enviado y no recibido (si es de taller) o lo planificado no ingresado (si es interno). **Viene precargado**: todo lo pendiente como «Aprobadas». Al cargar «Segunda» o «Descarte» en una variante, se descuenta solo de sus aprobadas. Debajo se ve el total «aprobadas · segunda · descarte».
   - Si se informaron etapas, arriba aparece «Según las etapas, «<última etapa>» terminó con N prendas OK… y hubo M con falla». Si las aprobadas precargadas superan esas N, avisa cuántas pasar a «Segunda» o «Descarte»: hay que revisar en qué talle y acabado están las fallas (las etapas se informan por total, no por variante).
4. «Confirmar ingreso». Aviso «Ingreso registrado: lo aprobado ya está en stock.» Número `IP-…`.
- **Aprobadas** → entran al depósito de producto terminado. **Segunda** → al depósito de segunda selección (si la orden no tiene, la columna está deshabilitada: «La orden no tiene depósito para segunda selección.»). **Descarte** → solo se registra, no entra a stock.
- Las prendas entran al stock valuadas al **costo estimado** de la prenda (materiales a costo promedio actual según ficha + tarifa del taller si corresponde).
- **Recepción de taller**: requiere tarifa vigente; si no hay: «No hay tarifa cargada para este taller y modelo. Cargala en Configuración de producción.» Al confirmar se **consume del depósito del taller** el material que indica la ficha para las prendas recibidas (aprobadas + segunda + descarte). Si la ficha pide más de lo que el taller tenía de esa orden, consume lo que había y avisa: «<SKU>: la ficha indica X y el taller tenía Y de esta orden.» El envío pasa a recibido parcial o recibido.
- **Producción interna** (backflush): lo que la planta no retiró explícitamente con «Entregar a planta» se consume solo según la ficha desde el depósito de materiales (primero lo reservado para la orden, después el libre). **Nunca se frena por falta de stock**: si el stock del insumo no alcanza, se consume igual lo que indica la ficha, el saldo del insumo queda **negativo** (se ve en rojo en Stock, para corregirlo con una compra o un ajuste) y la parte sin stock se costea con el costo promedio o, si no hay, con el **último costo** cargado del insumo. Aviso: «<SKU>: se consumieron N más de lo que había en stock; el saldo quedó negativo y se costeó con el último costo. Revisá el stock de ese insumo.» Los servicios (talleres, bordado, «varios») no llevan stock y siempre se consumen a su último costo. Criterio: lo importante es que el costo sea correcto aunque el stock de insumos no esté al día. Las prendas terminadas, en cambio, nunca quedan negativas.
- Cuando se ingresó todo lo planificado, la orden pasa a **Terminada**.
- Errores: «Se ingresan más prendas que las planificadas (N). Ajustá la orden antes de ingresar el excedente.», «Se reciben más prendas que las enviadas al taller y pendientes (N).», «El envío ya está cerrado.», «El envío no corresponde a esta orden.», «La orden no está liberada.», «Hay prendas que no son de esta orden.»
- Cada ingreso se lista con número, fecha, «recepción de taller» o «producción interna», cantidades, «costo est.» (con `costs.view`) y badge «Liquidado» si ya se liquidó al taller.

### Consumo pendiente y «Consumir según ficha» (órdenes anteriores)
Desde que el consumo no se frena por stock, las órdenes nuevas no quedan con consumo pendiente. Solo en órdenes anteriores con prendas ingresadas cuyo consumo según ficha no se registró, la orden muestra el aviso amarillo: «Consumo de materiales pendiente por las prendas ya ingresadas: <SKU (cantidad)>. Cuando el material esté en stock (recepción de compra registrada), registralo para que el costo real lo incluya.» con el botón «Consumir según ficha» (permiso `production.materials`).
- El pendiente = consumo teórico de las prendas ingresadas − lo ya consumido − lo que está en poder de talleres.
- «Consumir según ficha» descuenta todo el pendiente del depósito de materiales, aunque el stock no alcance (queda negativo y se costea con el último costo).
- Si no hay nada pendiente: «No hay consumos pendientes: lo entregado cubre la ficha de las prendas ingresadas.»
- Aviso de éxito: «Consumo de materiales registrado según la ficha.»

### Cómo cerrar una orden
1. En la guía de la orden, al terminar las etapas (o con «Terminar la orden ahora…»), revisá la tabla de OK / descarte por talle y tocá «Ingresar N a stock y cerrar» (permiso `production.plan`). Si las prendas ya se ingresaron desde «Ingresos y calidad», el botón es «Cerrar y calcular costo».
2. Requisitos:
   - **No puede haber materiales de la orden en poder de talleres**. Si hay: «Hay materiales de esta orden en poder de talleres: <SKU (cantidad)>. Registrá la devolución o el faltante antes de continuar.» → en la pestaña Talleres usá «Registrar devolución de …» o «Registrar faltante».
   - **Prendas ingresadas**: no se cierra una orden sin prendas en stock: «Antes de cerrar, ingresá a stock las prendas terminadas (cuántas salieron OK por talle). Si no se produjo nada, cancelá la orden.»
   - **Falta de insumos en stock: no impide cerrar.** Los insumos se consumen según la ficha igual (ver «Ingresos y calidad»): el costo real los incluye y el stock del insumo puede quedar negativo. Solo en órdenes anteriores con consumo pendiente puede aparecer el panel «Falta registrar consumo de materiales», que pide un motivo para «Cerrar igual».
3. Al cerrar: las prendas OK entran al depósito de producto terminado (y las de segunda al de segunda), se liberan las reservas que quedaban, se cierran los envíos a taller, se calcula el **costo real** y la orden queda Cerrada. Aviso «Orden cerrada: N prendas ingresaron a <depósito>.»
- Error si el estado no corresponde: «Solo se cierran órdenes en curso o terminadas.» (Borrador, Cerrada o Cancelada).
- Se puede cerrar una orden En curso con prendas pendientes; lo no ingresado simplemente no se produce.

### Cómo cancelar una orden
«Cancelar» → panel «Cancelar OP-…» con el impacto: se liberan las reservas; si hay materiales en talleres primero hay que registrar su devolución o faltante; lo ya consumido queda como costo de la orden cancelada. Completá «Motivo (obligatorio)» (mínimo 3 caracteres) → «Cancelar orden». Aviso «Orden cancelada.» Los envíos abiertos se cierran.

### Pestaña «Costos» (permiso `costs.view`)
Tabla con cada cálculo: «Estimado al liberar», «Real al cerrar» o «Consumido (orden cancelada)», con «Materiales», «Talleres», «Indirectos», «Total», «Unidades», «Costo unitario».
- **Costo estimado** (al liberar): materiales según ficha × costo promedio actual en el depósito de materiales (o último costo si no hay promedio), dividido por las prendas planificadas. No incluye taller.
- **Costo real** (al cerrar): materiales efectivamente consumidos (entregas a planta, consumos por ficha, consumos en taller y faltantes en taller, menos devoluciones, a su costo de salida) + tarifa del taller × prendas aprobadas y de segunda + indirectos por unidad si están configurados. Se divide por las unidades buenas (aprobadas + segunda): el descarte no suma unidades, así que su costo lo cargan las prendas buenas.
- Es un costo de gestión, no un resultado contable. Sin `costs.view` no se ven costos en ninguna parte de la orden.

---

## Liquidación de talleres

- **Ruta**: `/produccion/liquidaciones` (menú Producción → «Liquidación de talleres»). **Permiso**: `production.settle`.
- El taller cobra por prenda terminada según la tarifa del modelo vigente al momento de cada recepción. Se pagan las prendas **aprobadas y de segunda**; el descarte no se paga.

### Cómo liquidar un taller
1. Elegí el «Taller». Aparecen las «Recepciones sin liquidar» (número de ingreso, orden, modelo, fecha, «N prendas × tarifa», descartadas, importe).
2. Marcá las recepciones a liquidar.
3. Opcional: «Agregar descuento» (Concepto y $) por faltantes o fallas imputables al taller.
4. Si el taller emitió factura, dejá marcado «El taller emitió factura» y completá «Tipo» (FC, FB, FA), «Punto de venta», «Número», «IVA %» (0 monotributo, 21, 10,5). Si no, desmarcalo y queda como liquidación interna.
5. «Fecha» y «Vencimiento» (vacío: según la condición de pago del taller).
6. Revisá «Bruto − descuentos = neto (+ IVA)» y tocá «Registrar liquidación».
7. Aviso «Liquidación LT-… registrada por $X. Quedó en la cuenta corriente del taller.» Se crea el comprobante de compra y la deuda en Cuentas a pagar del taller; se paga desde Pagos. Las recepciones quedan marcadas «Liquidado».
- Errores: «Los descuentos superan el importe a liquidar.», «Alguna de las recepciones ya fue liquidada.», «Ese comprobante del taller ya está cargado.», «Hay recepciones de otro taller.», «Elegí al menos una recepción».
- Abajo: «Liquidaciones registradas» con número, taller, fecha, total y descuentos.

---

## Conexiones con stock, compras y costos

- **Stock de materiales**: liberar una orden **reserva** material en el depósito «Materiales desde» (baja el disponible, no el físico). Entregar a planta, consumir según ficha y el consumo en taller generan movimientos de consumo de producción; devolver genera reingreso; los envíos a taller son transferencias al depósito del taller. Todo se ve en el kardex del material (Stock).
- **Stock de producto terminado**: solo el ingreso con control de calidad suma stock (aprobadas al depósito de producto terminado, segunda al de segunda), valuado al costo estimado de la prenda.
- **Depósitos de taller**: el stock en poder de cada taller es un saldo más en su depósito virtual; se puede consultar en Stock.
- **Compras**: «Pedir faltantes a Compras» genera una solicitud de compra vinculada a la orden. Al registrar la recepción, el material queda disponible (libre) para entregar o «Consumir según ficha».
- **Cuentas a pagar**: la liquidación de talleres crea el comprobante y la deuda con el taller.
- **Costos**: el costo promedio de los materiales (que se actualiza con las recepciones de compra) alimenta el costo estimado de fichas y órdenes; el costo real se calcula al cerrar la orden.
- **Alertas y reportes**: el centro de Alertas avisa faltantes de materiales en órdenes liberadas/en curso y órdenes atrasadas.

## Preguntas frecuentes rápidas

- **«No me deja liberar la orden»** → falta ficha técnica activa del modelo, o la ficha no tiene material para algún acabado de la orden. No es necesario tener todo el stock: se puede liberar con faltantes.
- **«No veo el botón Liberar / Cerrar / Cancelar»** → necesitás `production.plan`; además Liberar solo aparece en Borrador, Cerrar en En curso/Terminada y Cancelar en Borrador/Liberada/En curso.
- **«No me deja recibir del taller»** → falta la tarifa del taller para ese modelo (Config. de producción → «Tarifas de talleres»), o estás recibiendo más de lo enviado y pendiente.
- **«No me deja cerrar»** → hay materiales en poder del taller (registrá devolución o faltante) o no se ingresó ninguna prenda (cargalas en el último paso de la guía). La falta de insumos en stock no frena el cierre.
- **«Un insumo tiene stock negativo»** → se consumió en producción más de lo que figuraba en stock (el costo se calculó igual con su último costo). Registrá la compra que falta o corregí el stock con un ajuste.
- **«La orden no aparece en Mis tareas»** → la orden no está Liberada/En curso, todas sus etapas están cerradas, o la próxima etapa está asignada a un taller.
- **«No puedo cargar segunda»** → la orden se creó sin depósito de segunda selección.
- **«Cambié la ficha y la orden sigue con la anterior»** → es así a propósito: la orden congela la versión vigente al liberarse.
- **«No aparece el modelo al crear la orden»** → solo se listan modelos en estado Activo.
