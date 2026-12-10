// Por ahora, recibir un pedido de compra SOLO registra lo que llegó (quién, cuánto y cuándo):
// no suma al stock, no crea movimientos de kardex ni recalcula el CPP.
// Para volver a que recibir mueva el inventario, definir RECEPCION_MUEVE_INVENTARIO=true en el servidor.
export const RECEPCION_MUEVE_INVENTARIO = process.env.RECEPCION_MUEVE_INVENTARIO === "true";
