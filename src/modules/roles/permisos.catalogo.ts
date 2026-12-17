// Catálogo de permisos asignables a un rol.
//
// Un permiso es un par recurso + acción (ej. "personal.empleados" + "eliminar").
// Solo se listan aquí los módulos que YA están protegidos con requirePermiso:
// si un módulo aparece en el catálogo, marcar/desmarcar sus permisos tiene
// efecto real. Los módulos que todavía usan authorize(...roles) se irán
// agregando a medida que se migren.

export interface AccionCatalogo {
  clave: string;
  nombre: string;
}

export interface RecursoCatalogo {
  clave: string;
  nombre: string;
  descripcion?: string;
  acciones: AccionCatalogo[];
}

export interface ModuloCatalogo {
  clave: string;
  nombre: string;
  recursos: RecursoCatalogo[];
}

const VER = { clave: "ver", nombre: "Ver" };
const CREAR = { clave: "crear", nombre: "Crear" };
const EDITAR = { clave: "editar", nombre: "Editar" };
const ELIMINAR = { clave: "eliminar", nombre: "Eliminar" };

export const PERMISOS_CATALOGO: ModuloCatalogo[] = [
  {
    clave: "personal",
    nombre: "Personal",
    recursos: [
      {
        clave: "personal.empleados",
        nombre: "Empleados",
        descripcion: "\"Ver\" también es necesario para elegir empleados en horarios, ausencias y reportes.",
        acciones: [VER, CREAR, EDITAR, ELIMINAR],
      },
      {
        clave: "personal.horarios",
        nombre: "Horarios",
        acciones: [VER, CREAR, EDITAR, ELIMINAR],
      },
      {
        clave: "personal.asignaciones",
        nombre: "Asignación de horarios",
        acciones: [VER, CREAR, ELIMINAR],
      },
      {
        clave: "personal.ausencias",
        nombre: "Ausencias y vacaciones",
        acciones: [VER, CREAR, EDITAR, ELIMINAR],
      },
      {
        clave: "personal.sobretiempos",
        nombre: "Sobretiempos",
        descripcion: "Horas extra por trabajador y día; se ven en el Rayador de mitas. Para elegir trabajadores hace falta también «Empleados: Ver».",
        acciones: [VER, CREAR, EDITAR, ELIMINAR],
      },
      {
        clave: "personal.asistencia",
        nombre: "Marcaciones y reportes de asistencia",
        acciones: [VER],
      },
      {
        clave: "personal.biometrico",
        nombre: "Biométrico",
        descripcion: "Sincronizar = traer marcaciones y reenviar empleados pendientes al dispositivo.",
        acciones: [
          { clave: "ver_estado", nombre: "Ver estado de conexión" },
          VER,
          { clave: "sincronizar", nombre: "Sincronizar" },
        ],
      },
    ],
  },
  {
    clave: "logistica",
    nombre: "Logística",
    // Las pantallas de logística se consultan datos entre sí (flota lee
    // lotes, reportes lee liquidaciones, etc.), así que LEER cualquier dato
    // del módulo requiere solo tener algún permiso "logistica.*"
    // (requireModulo). "Ver" de cada recurso controla qué pantallas y
    // opciones del menú aparecen; las acciones sí son granulares.
    recursos: [
      {
        clave: "logistica.parametros",
        nombre: "Parámetros",
        descripcion: "Municipios, tipos de mineral, ingenios, conceptos, alícuotas, tarifas y precios de combustible.",
        acciones: [VER, CREAR, EDITAR, ELIMINAR],
      },
      {
        clave: "logistica.flota",
        nombre: "Flota",
        descripcion: "Transportistas, vehículos y choferes. Editar incluye cambiar el estado de un vehículo.",
        acciones: [VER, CREAR, EDITAR, ELIMINAR],
      },
      {
        clave: "logistica.lotes",
        nombre: "Lotes de despacho",
        descripcion: "Editar incluye avanzar estado, pesaje, combustible entregado y transbordo.",
        acciones: [
          VER, CREAR, EDITAR,
          { clave: "anular", nombre: "Anular" },
          { clave: "importar", nombre: "Importar histórico" },
        ],
      },
      {
        clave: "logistica.f101",
        nombre: "Formularios 101",
        acciones: [
          VER,
          { clave: "gestionar", nombre: "Vincular / reutilizar / marcar petición" },
          { clave: "anular", nombre: "Anular" },
        ],
      },
      {
        clave: "logistica.liquidaciones",
        nombre: "Liquidaciones",
        descripcion: "Editar = agregar/quitar conceptos. Eliminar = borrar un borrador.",
        acciones: [
          VER, CREAR, EDITAR,
          { clave: "eliminar", nombre: "Eliminar borrador" },
          { clave: "cerrar", nombre: "Cerrar" },
          { clave: "anular", nombre: "Anular" },
        ],
      },
      {
        clave: "logistica.reportes",
        nombre: "Reportes y cierre mensual",
        acciones: [VER, { clave: "cerrar_mes", nombre: "Cierre mensual" }],
      },
    ],
  },
  {
    clave: "inventario",
    nombre: "Inventario",
    // "Ver" de cada recurso controla qué pantallas y opciones del menú aparecen.
    // Los datos de consulta (listas de compras, vales, productos, stock) siguen
    // abiertos a cualquier usuario autenticado porque otras pantallas los
    // necesitan; las acciones que modifican datos sí son granulares.
    // ADMIN-only (ajustes, correcciones, backfill, monitoreo) no se asigna por rol.
    recursos: [
      {
        clave: "inventario.compras",
        nombre: "Pedidos de compra",
        descripcion: "Crear pedidos a proveedores y seguirlos: si llegaron, si tienen factura o recibo. Lo que llega a almacén se confirma en Recepción de compras.",
        acciones: [
          VER, CREAR,
          { clave: "documento", nombre: "Registrar factura o recibo" },
          { clave: "anular", nombre: "Anular pedido (que aún no llegó)" },
          { clave: "ver_anulaciones", nombre: "Ver historial de pedidos anulados" },
        ],
      },
      {
        clave: "inventario.recepcion",
        nombre: "Recepción de compras",
        descripcion: "Confirmar con las cantidades reales lo que llegó de cada pedido de compra. Por ahora recibir solo registra lo que llegó: no mueve el stock ni el costo.",
        acciones: [
          VER,
          { clave: "recibir", nombre: "Recibir" },
          { clave: "alerta_incompletos", nombre: "Recibir aviso al instante cuando un pedido llega incompleto" },
          { clave: "recibir_solicitudes", nombre: "Ingresar a stock lo de solicitudes de pago (Marte)" },
          { clave: "anular", nombre: "Anular compra ya recibida (revierte el stock si lo movió)" },
          { clave: "ver_anulaciones", nombre: "Ver historial de compras recibidas anuladas" },
        ],
      },
      {
        clave: "inventario.pedidos",
        nombre: "Pedidos a proveedor",
        descripcion: "Seguimiento de órdenes de compra sin afectar el stock.",
        acciones: [VER, CREAR, { clave: "cancelar", nombre: "Cancelar" }],
      },
      {
        clave: "inventario.vales",
        nombre: "Vales de salida",
        descripcion: "Registrar, aprobar y entregar vales. Crear la solicitud de un vale está abierto a todo usuario.",
        acciones: [
          VER,
          { clave: "aprobar", nombre: "Aprobar" },
          { clave: "entregar", nombre: "Entregar" },
          { clave: "rechazar", nombre: "Rechazar" },
          { clave: "anular", nombre: "Anular" },
          { clave: "ver_resumenes", nombre: "Ver auditoría y resumen por solicitante" },
        ],
      },
      {
        clave: "inventario.vales_historicos",
        nombre: "Vales y compras históricos",
        descripcion: "Acceso a la pantalla. Para registrar cada cosa también hacen falta los permisos de Pedidos de compra (crear), Recepción (recibir) y Vales (aprobar, entregar).",
        acciones: [VER],
      },
      {
        clave: "inventario.cierre",
        nombre: "Cierre mensual",
        descripcion: "Cerrar y reabrir meses del inventario y ver los diagnósticos de saldos y precios.",
        acciones: [
          { clave: "cerrar_mes", nombre: "Cerrar mes" },
          { clave: "reabrir_mes", nombre: "Reabrir mes" },
          { clave: "diagnosticos", nombre: "Diagnósticos" },
        ],
      },
      {
        clave: "inventario.productos",
        nombre: "Productos y categorías",
        acciones: [VER, CREAR, EDITAR, ELIMINAR],
      },
      {
        clave: "inventario.proveedores",
        nombre: "Proveedores",
        acciones: [VER, CREAR, EDITAR, ELIMINAR],
      },
      {
        clave: "inventario.stock",
        nombre: "Stock y cargas",
        descripcion: "Ver stock; importar catálogo, stock y saldos y editar el stock inicial (incluye reiniciar y sincronizar el stock); registrar entradas y salidas manuales.",
        acciones: [
          VER,
          { clave: "importar", nombre: "Importar y editar stock inicial" },
          { clave: "movimientos_manuales", nombre: "Entradas y salidas manuales" },
        ],
      },
      {
        clave: "inventario.reportes",
        nombre: "Reportes",
        acciones: [VER],
      },
      {
        clave: "inventario.bitacora_ajustes",
        nombre: "Bitácora de ajustes",
        descripcion: "Ver los ajustes de inventario y sus motivos. Registrar solo anota la explicación: no cambia stock, saldos ni precios.",
        acciones: [VER, { clave: "registrar", nombre: "Registrar motivo de ajuste" }],
      },
      {
        clave: "inventario.contabilidad",
        nombre: "Contabilidad",
        descripcion: "Editar = crear y modificar centros de costo, funciones de gasto, sectores y cuentas contables. Eliminar = borrarlos (no deja borrar lo que está en uso).",
        acciones: [VER, EDITAR, ELIMINAR],
      },
    ],
  },
  {
    clave: "pagos",
    nombre: "Pagos",
    recursos: [
      {
        clave: "pagos.solicitudes",
        nombre: "Solicitudes de pago",
        descripcion:
          "Registro de las solicitudes de pago a presidencia. Crear/Editar arma la solicitud; cada firma (Revisó, VºBº, Administración) y el pago tienen su propio permiso.",
        acciones: [
          VER, CREAR, EDITAR,
          { clave: "revisar", nombre: "Firmar como Revisó" },
          { clave: "visto_bueno", nombre: "Firmar el VºBº" },
          { clave: "autorizar", nombre: "Firmar como Administración" },
          { clave: "pagar", nombre: "Registrar el pago" },
          { clave: "anular", nombre: "Anular" },
        ],
      },
      {
        clave: "pagos.facturas",
        nombre: "Facturas electrónicas (SIAT)",
        descripcion:
          "Facturas y anulaciones que llegan por correo desde el SIAT. Ver = consultarlas por proveedor; Sincronizar = leer el correo en ese momento.",
        acciones: [
          VER,
          { clave: "sincronizar", nombre: "Leer el correo ahora" },
          { clave: "proveedores", nombre: "Ligar y crear proveedores desde las facturas" },
        ],
      },
    ],
  },
  {
    clave: "caja",
    nombre: "Caja Chica",
    // "Ver" de cada recurso controla qué pantallas y opciones del menú aparecen.
    // Los datos de consulta de Caja Chica solo se entregan a quien tenga al menos
    // un permiso "caja.*" (las pantallas comparten catálogos); las acciones que
    // modifican datos son granulares. Reiniciar datos transaccionales y los
    // ajustes de contabilidad siguen siendo solo de ADMIN.
    recursos: [
      {
        clave: "caja.parametros",
        nombre: "Parámetros",
        descripcion:
          "Cajas, cuentas bancarias, centros de costo, funciones de gasto, cuentas contables, partidas y comprobantes configurables. Crear/Editar los modifica; Eliminar los borra.",
        acciones: [
          VER, CREAR, EDITAR, ELIMINAR,
          { clave: "retenciones", nombre: "Crear y editar conceptos de retención" },
        ],
      },
      {
        clave: "caja.gastos",
        nombre: "Gastos",
        descripcion: "Crear incluye la carga masiva desde Excel; Editar incluye clasificar varios gastos a la vez.",
        acciones: [VER, CREAR, EDITAR, { clave: "anular", nombre: "Anular gasto" }],
      },
      {
        clave: "caja.saldos",
        nombre: "Saldos y movimientos",
        descripcion: "Movimientos de banco y de fondo de la caja, remesas y cuadre de saldos.",
        acciones: [
          VER,
          { clave: "registrar", nombre: "Registrar movimientos y remesas" },
          { clave: "anular", nombre: "Anular movimientos de banco" },
          { clave: "cuadre", nombre: "Cuadrar saldos" },
        ],
      },
      {
        clave: "caja.presupuestos",
        nombre: "Presupuesto",
        descripcion: "Crear incluye duplicar un presupuesto.",
        acciones: [VER, CREAR, EDITAR, ELIMINAR],
      },
      {
        clave: "caja.rendiciones",
        nombre: "Rendiciones",
        descripcion: "Cerrar y anular fijan el estado final de los gastos de la rendición.",
        acciones: [
          VER, CREAR,
          { clave: "cerrar", nombre: "Cerrar rendición" },
          { clave: "anular", nombre: "Anular rendición" },
          ELIMINAR,
        ],
      },
      {
        clave: "caja.reportes",
        nombre: "Reportes",
        acciones: [VER],
      },
    ],
  },
  {
    clave: "tareas",
    nombre: "Parte diario y tareas",
    // Todos los usuarios ven y llenan su propio parte sin necesitar permisos. Los
    // jefes de área ven y asignan tareas a su área por ser jefes (se define en
    // Tareas → Áreas, no por rol). Estos permisos son solo para la cabeza.
    recursos: [
      {
        clave: "tareas.global",
        nombre: "Todas las áreas",
        descripcion: "Ver los partes y tareas de todas las áreas. Asignar = crear y editar tareas a cualquier trabajador.",
        acciones: [VER, { clave: "asignar", nombre: "Asignar tareas" }],
      },
      {
        clave: "tareas.organigrama",
        nombre: "Organigrama",
        descripcion: "Ver el organigrama completo (quién está a cargo de quién). Modificarlo requiere además gestionar áreas.",
        acciones: [VER],
      },
      {
        clave: "tareas.areas",
        nombre: "Áreas de trabajo",
        descripcion: "Crear áreas, elegir su jefe y mover trabajadores entre áreas.",
        acciones: [{ clave: "gestionar", nombre: "Gestionar" }],
      },
    ],
  },
  {
    clave: "pedidosLocales",
    nombre: "Pedidos locales",
    // Los jefes de área hacen pedidos para su área por ser jefes (Tareas → Áreas),
    // sin necesitar estos permisos.
    recursos: [
      {
        clave: "pedidosLocales.pedidos",
        nombre: "Pedidos",
        descripcion: "Ver = ver los pedidos de todas las áreas. Crear = hacer pedidos para su propia área aunque no sea jefe.",
        acciones: [VER, CREAR],
      },
      {
        clave: "pedidosLocales.aprobacion",
        nombre: "Aprobación",
        descripcion: "Aprobar o rechazar cada línea y cerrar lo que no se comprará. Quien aprueba puede pedir para cualquier área y su pedido queda aprobado.",
        acciones: [{ clave: "aprobar", nombre: "Aprobar" }],
      },
      {
        clave: "pedidosLocales.cotizaciones",
        nombre: "Cotizaciones",
        descripcion:
          "Armar el PDF de cotización para un proveedor con lo aprobado y crear proveedores nuevos. Ver = ver lo aprobado por comprar y las cotizaciones hechas. Aprobar = elegir cuál de las cotizaciones a varios proveedores es la que pasa a la solicitud de pago. Eliminar = borrar una cotización. Quien arma solicitudes de pago (Pagos → Solicitudes de pago: Crear/Editar) ya puede cotizar sin este permiso; quien aprueba pedidos también puede aprobar y eliminar cotizaciones.",
        acciones: [VER, CREAR, { clave: "aprobar", nombre: "Aprobar" }, ELIMINAR],
      },
      {
        clave: "pedidosLocales.envios",
        nombre: "Envíos al campamento (en prueba)",
        descripcion: "Ver = el estado de todos los pedidos, sin precios. Enviar = confirmar lo que se manda. Recibir = confirmar en almacén lo que llegó.",
        acciones: [VER, { clave: "enviar", nombre: "Confirmar envíos" }, { clave: "recibir", nombre: "Confirmar llegada" }],
      },
    ],
  },
  {
    clave: "sistema",
    nombre: "Sistema",
    recursos: [
      {
        clave: "sistema.roles",
        nombre: "Roles y permisos",
        descripcion: "Quien pueda editar roles puede darse a sí mismo cualquier permiso: asignar con cuidado.",
        acciones: [VER, CREAR, EDITAR, ELIMINAR],
      },
    ],
  },
];

// Código del rol con acceso total. No depende de RolPermiso y no se puede
// editar, desactivar ni borrar: evita que el sistema quede sin administrador.
export const ROL_SUPERADMIN = "ADMIN";

const PERMISOS_VALIDOS = new Set(
  PERMISOS_CATALOGO.flatMap((m) => m.recursos.flatMap((r) => r.acciones.map((a) => `${r.clave}:${a.clave}`))),
);

export function esPermisoValido(recurso: string, accion: string): boolean {
  return PERMISOS_VALIDOS.has(`${recurso}:${accion}`);
}

export function todosLosPermisos(): string[] {
  return [...PERMISOS_VALIDOS];
}
