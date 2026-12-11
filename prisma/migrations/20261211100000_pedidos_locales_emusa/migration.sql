-- Las cotizaciones de pedidos locales también llevan la empresa (MARTE o EMUSA) del pedido del que vienen
ALTER TABLE "CotizacionPedidoLocal" ADD COLUMN "empresa" TEXT NOT NULL DEFAULT 'MARTE';
