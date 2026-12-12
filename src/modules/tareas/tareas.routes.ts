import { Router } from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requirePermiso } from "../../middleware/permiso.middleware.js";
import { tareasController as c } from "./tareas.controller.js";

// Parte diario y tareas. Todo usuario autenticado accede a lo suyo; lo que ve de
// otros (su área si es jefe, todo si es la cabeza) lo decide el servicio según
// el área y el permiso tareas.global. Solo gestionar áreas pide permiso explícito.
const router = Router();
router.use(authenticate);

router.get("/contexto", c.contexto);
router.get("/equipo", c.equipo);

router.get("/parte", c.obtenerParte);
router.put("/parte", c.guardarParte);
router.post("/parte/entregar", c.entregarParte);
router.post("/parte/revisar", c.revisarParte);

router.post("/parte/comentarios", c.comentarParte);
router.get("/partes", c.listarPartes);

router.get("/resumen", c.resumen);

router.get("/tareas", c.listarTareas);
router.post("/tareas", c.crearTarea);
router.post("/tareas/arrastrar", c.arrastrar);
router.patch("/tareas/:id", c.actualizarTarea);
router.put("/tareas/:id/reporte", c.reportarDia);
router.delete("/tareas/:id", c.eliminarTarea);

router.get("/areas", c.listarAreas);
router.get("/areas/usuarios", requirePermiso("tareas.areas", "gestionar"), c.usuariosAreas);
router.post("/areas", requirePermiso("tareas.areas", "gestionar"), c.crearArea);
router.patch("/areas/:id", requirePermiso("tareas.areas", "gestionar"), c.actualizarArea);
router.delete("/areas/:id", requirePermiso("tareas.areas", "gestionar"), c.eliminarArea);
router.put("/areas/:id/miembros", requirePermiso("tareas.areas", "gestionar"), c.miembrosArea);
router.put("/areas/:id/pedidores", requirePermiso("tareas.areas", "gestionar"), c.pedidoresArea);

// El organigrama solo lo ve quien tenga el permiso (por defecto, solo ADMIN)
router.get("/organigrama", requirePermiso("tareas.organigrama", "ver"), c.organigrama);
router.post("/organigrama/superiores", requirePermiso("tareas.areas", "gestionar"), c.agregarSuperior);
router.delete("/organigrama/superiores", requirePermiso("tareas.areas", "gestionar"), c.quitarSuperior);

export default router;
