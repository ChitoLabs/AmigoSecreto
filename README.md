# Amigo Secreto

Organizá un intercambio de regalos sin pedir cuentas ni correos. La persona que organiza crea el grupo, reparte códigos individuales y realiza el sorteo. Cada participante arma su lista y, cuando se hace el sorteo, ve a quién le regala y qué pidió.

## Instalar con Docker

Necesitás [Docker con Compose v2](https://docs.docker.com/compose/install/). No hace falta instalar Node.js en el servidor.

### Con la imagen lista, sin compilar

La imagen `ghcr.io/chitolabs/amigosecreto:1.0.1` admite **x86-64 (`linux/amd64`) y ARM64 (`linux/arm64/v8`)**. Docker elige la variante automáticamente. Descargá solo el YAML en una carpeta nueva:

```sh
mkdir AmigoSecreto
cd AmigoSecreto
curl -fsSL https://raw.githubusercontent.com/ChitoLabs/AmigoSecreto/main/compose.image.yaml -o compose.yaml
docker compose up -d --wait
```

Si ya instalaste `1.0.0`, actualizá el YAML en el mismo directorio y ejecutá `docker compose up -d --wait`. Si usás Portainer, cambiá la etiqueta a `1.0.1` y volvé a desplegar tu stack sin cambiar el volumen. ARM de 32 bits no está incluido.

### Desde el código fuente

Para compilar la imagen vos mismo, necesitás también [Git](https://git-scm.com/downloads):

```sh
git clone https://github.com/ChitoLabs/AmigoSecreto.git
cd AmigoSecreto
docker compose up -d --build --wait
```

Abrí **[http://localhost:8081](http://localhost:8081)** en el equipo que corre Docker. `docker compose ps` debe mostrar el servicio como saludable.

| Para acceder… | Configuración |
| --- | --- |
| En el mismo equipo | No cambies nada: por defecto solo escucha en `127.0.0.1:8081`. |
| Desde una red privada o VPN | Ejecutá `BIND_HOST=192.0.2.10 docker compose up -d --build --wait`, reemplazando la IP de ejemplo `192.0.2.10` por la IP local o de VPN del servidor Docker. Abrí `http://<IP_PRIVADA>:8081` desde los dispositivos con acceso a esa red. |
| Desde Internet | Usá un dominio y un proxy inverso con HTTPS. Si el proxy está en otro servidor, conectalos por una red privada o VPN y usá esa IP como destino `http://<IP_PRIVADA>:8081`. No publiques el puerto `8081` directamente en Internet. Si el intercambio es privado, restringí también el acceso al sitio. |

En todas las recreaciones del contenedor, repetí `BIND_HOST` si necesitás mantener una IP privada distinta de la predeterminada. HTTPS en el proxy no cifra el tramo entre el proxy y la app; usá una conexión de confianza para ese tramo.

## Cómo se usa

### Si organizás el intercambio

1. **Creá un intercambio y guardá tu código de coordinador.** Aparece al crear el grupo. No se recupera desde la página de ingreso usando solo el nombre del intercambio.
2. **Agregá a los participantes y compartí los códigos por privado.** Cada código nuevo tiene 8 caracteres. En **Ver ficha** podés copiarlo, generar otro, o elegir uno de 8 letras o números. Al reemplazarlo, el anterior deja de funcionar. Desde la misma ficha podés ver los regalos, imágenes y enlaces del participante. Si vos también participás, agregate a la lista y usá tu código individual para esa parte.
3. **Configurá las exclusiones y hacé el sorteo.** Una exclusión puede ir en un sentido o en ambos. Si no es posible asignarle a cada persona un destinatario distinto, la app te avisa sin guardar un resultado. Un sorteo confirmado no se puede repetir. Después del sorteo podés editar exclusiones, pero no agregar participantes ni cambiar asignaciones; si una exclusión contradice el resultado, el panel te avisa.

Para volver al panel, elegí **Acceder a un intercambio existente** y usá tu código de coordinador. Cualquiera con ese código puede administrar el grupo: mantenelo en privado.

### Si participás

1. Elegí **Acceder a un intercambio existente** y pegá el código que te pasó la persona que organiza.
2. Antes del sorteo, lo primero que ves es **Agregá un regalo a tu lista**. Con el nombre alcanza. Podés guardar hasta 20 regalos y adjuntar a cada uno un enlace y una imagen JPG, PNG o WebP de hasta **5 MB**. El navegador reduce las fotos grandes antes de enviarlas.
3. Después del sorteo, ves a quién le regalás y su lista. Tocá una foto para ampliarla; el botón **Cerrar** o `Esc` vuelve a la lista. Los enlaces se abren en otra pestaña. Para cambiar tu lista, desplegá **Ver y editar mi lista de regalos**.

## Datos, actualizaciones y respaldo

- La app guarda los datos en SQLite, en `/app/data/amigo.sqlite`, dentro del volumen de Compose `exchange-data`. Detener o recrear el contenedor con el mismo proyecto de Compose no elimina el volumen. **No ejecutes `docker compose down -v`** si querés conservarlo.
- Hacé un respaldo del volumen antes del sorteo y antes de actualizar. Para copiar los archivos de SQLite sin escrituras concurrentes, detené primero el servicio con `docker compose stop` y respaldá el volumen completo. Después podés volver a iniciarlo con `docker compose start`.
- Para actualizar desde el código: `git pull` y `docker compose up -d --build --wait`. Para actualizar desde la imagen: descargá el YAML de la versión nueva y ejecutá `docker compose up -d --wait`. En ambos casos usá el mismo directorio de Compose y la misma configuración de `BIND_HOST`. No compartas el respaldo: contiene códigos y datos privados de los intercambios.

## Desarrollo y pruebas

Con Node.js 24, ejecutá `node --test` desde la raíz. `node server.mjs` arranca la app en el puerto `8081`; para aislar una prueba local, configurá `PORT` y `DB_PATH`. El servicio ofrece `GET /health` para verificar que está levantado.
