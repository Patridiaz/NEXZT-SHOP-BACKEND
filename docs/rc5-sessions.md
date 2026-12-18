# RC5 · Identidad persistente de sesión

PostgreSQL genera sessionGeneration (UUID aleatorio por inserción) y administra sessionVersion (bigint inicialmente 1). El trigger impide cambiar el ID o restaurar estos campos por DML. Un cambio efectivo de hash de contraseña, correo, rol o estado incrementa el contador una vez por actualización. Una cuenta recreada recibe otra generación, incluso con el mismo ID. El HMAC v3 de sb vincula ambos valores sin exponerlos. Los JWT anteriores a RC5 dejan de ser válidos. Se requiere iniciar sesión nuevamente.

## Transición

- Detener tráfico autenticado y retirar procesos antiguos antes de activar RC5. **No admitir coexistencia de versiones anteriores y nuevas sirviendo tráfico autenticado.**
- Verificar la base de ocho migraciones y prever bloqueo de la tabla durante la asignación de UUID. La novena debe ejecutarla el migrador propietario de la tabla, con permiso para crear la función y el trigger en public. Si ya figura una variante experimental de la novena, detenerse y revisar el esquema. TypeORM no volverá a aplicarla por cambiar el archivo.
- nextz_app necesita USAGE de esquema y secuencia, SELECT, INSERT y UPDATE de los campos necesarios. El trigger opera con SECURITY INVOKER. No requiere EXECUTE directo, DDL, propiedad, TRIGGER, TRUNCATE, permisos administrativos ni pertenecer al rol migrador. Revisar privilegios heredados. La prueba reproduce DELETE sobre usuarios. Retirarlo posteriormente tras confirmar que ningún procedimiento externo lo requiere.
- **Rotar JWT_SECRET en todas las instancias después de cualquier rollback o restauración que pueda recuperar estados anteriores, antes de reabrir tráfico autenticado.** No aceptar la clave previa. Verificar 401 con una sesión antigua y 200 en GET / tras un login nuevo.

## Ensayo Docker desechable

Usar un host de pruebas Linux con Bash, Git, tar, Docker local por socket Unix y un checkout limpio de RC5 sin secretos. Nunca ejecutar en producción. Desde la raíz del repositorio:

```bash
bash -n scripts/test-rc5-isolated.sh
bash scripts/test-rc5-isolated.sh --isolated-test
```

El script imprime el SHA de HEAD y usa solo archivos rastreados permitidos. La preparación descarga PostgreSQL 17 y construye una imagen de Node 22 con npm ci. No instalar Node en el host. La ejecución comparte únicamente el loopback de un contenedor sin red externa. No se publican puertos. Los roles usan claves efímeras. nextz_session_test parte de ocho migraciones y la prueba aplica la novena. nextz_payment_test recibe las nueve.

Se comprueban build, TypeScript y 313 pruebas (132 generales, 155 de integración y 26 e2e). Un fallo o conteo distinto devuelve error. El cierre retira los contenedores, la imagen etiquetada para la ejecución y el directorio temporal. Las imágenes base y la caché de Docker se conservan.
