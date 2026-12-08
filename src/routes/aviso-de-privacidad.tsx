import { createFileRoute, Link } from "@tanstack/react-router";
import { seo } from "@/lib/seo";
import { COMPANY_NAME } from "@/lib/contact";
import { LegalPage, LegalSection as Section, SupportMail } from "@/components/legal";

export const Route = createFileRoute("/aviso-de-privacidad")({
  head: () => ({
    ...seo({
      title: "Aviso de Privacidad | Scheduling Pilot",
      description:
        "Aviso de Privacidad Integral de Scheduling Pilot conforme a la Ley Federal de Protección de Datos Personales en Posesión de los Particulares.",
      path: "/aviso-de-privacidad",
    }),
  }),
  component: AvisoPage,
});

/**
 * The privacy notice Mexican law requires, in Spanish. It says the same as
 * /privacy: change both together.
 */
const UPDATED = "7 de diciembre de 2026";

function AvisoPage() {
  const mail = <SupportMail />;

  return (
    <div lang="es">
      <LegalPage
        title="Aviso de Privacidad Integral"
        updated={UPDATED}
        updatedLabel="Última actualización:"
        intro={
          <p>
            Este aviso se emite conforme a la Ley Federal de Protección de Datos Personales en
            Posesión de los Particulares (LFPDPPP) y su normativa. La versión en inglés es nuestra{" "}
            <Link to="/privacy" className="text-primary underline">
              Privacy Policy
            </Link>
            .
          </p>
        }
      >
        <Section title="1. Responsable">
          <p>
            {COMPANY_NAME}, con domicilio en California, Estados Unidos de América, es responsable
            del tratamiento de los datos personales que recaba a través de Scheduling Pilot (el
            sitio schedulingpilot.com, las aplicaciones para Android y iPhone, la pantalla
            compartida de checado y el reloj checador Scheduling Pilot). Contacto: {mail}.
          </p>
          <p>
            Cuando su empleador usa Scheduling Pilot para administrar a su personal, su empleador
            es el responsable de los datos de trabajo, y {COMPANY_NAME} actúa como encargado,
            tratándolos solo por cuenta y siguiendo las instrucciones de su empleador.
          </p>
        </Section>

        <Section title="2. Datos personales que tratamos">
          <ul>
            <li>
              <strong>Identificación y contacto:</strong> nombre, correo electrónico, contraseña
              (guardada solo de forma cifrada) y, si su empleador los captura, teléfono y número de
              empleado.
            </li>
            <li>
              <strong>Datos laborales:</strong> empresa, puesto, departamento, horarios y turnos,
              entradas y salidas, descansos, tarjetas de tiempo y sus notas, solicitudes de
              vacaciones y ausencias, disponibilidad, cambios de turno y mensajes en la aplicación.
            </li>
            <li>
              <strong>Ubicación precisa:</strong> solo con la pantalla del reloj abierta, al checar
              entrada y salida, si su empleador lo usa. Nunca en segundo plano.
            </li>
            <li>
              <strong>NIP para checar:</strong> código de 4 dígitos.
            </li>
            <li>
              <strong>Datos de facturación de empresas clientes:</strong> nombre de la empresa,
              plan, facturas y correo de envío. No recabamos números de tarjeta.
            </li>
            <li>
              <strong>Datos técnicos:</strong> dirección IP, fecha y hora de las solicitudes y
              dirección técnica para notificaciones.
            </li>
          </ul>
          <h3>Datos personales sensibles</h3>
          <p>
            Si su empleador activa el checado por rostro, tratamos una <strong>plantilla
            biométrica de su rostro</strong> (un conjunto de números). La imagen de la cámara se
            convierte en números en el dispositivo y <strong>nunca se sube ni se guarda una
            fotografía</strong>. Solo se usa para reconocerle al checar en su empresa. Este dato
            sensible solo se recaba con su <strong>consentimiento expreso</strong>, que usted otorga
            al marcar la casilla de aceptación antes de registrar su rostro; queda registrada la
            fecha y hora. Siempre puede usar su NIP en lugar de su rostro.
          </p>
          <p>
            Las huellas dactilares, cuando una empresa usa un lector de huellas, se guardan
            cifradas solo en la tableta de checado y nunca se envían a nuestros servidores.
          </p>
          <p>
            Las solicitudes de ausencia pueden indicar el tipo (por ejemplo, enfermedad), pero no
            recabamos expedientes médicos.
          </p>
        </Section>

        <Section title="3. Finalidades">
          <p>Usamos sus datos únicamente para estas finalidades, necesarias para el servicio:</p>
          <ul>
            <li>crear y administrar su cuenta e iniciar sesión;</li>
            <li>mostrar horarios, registrar entradas, salidas y descansos y calcular tarjetas de tiempo;</li>
            <li>verificar su ubicación o identidad al checar, cuando su empleador lo activa;</li>
            <li>gestionar vacaciones, ausencias, cambios de turno y mensajes;</li>
            <li>enviar notificaciones, correos de la cuenta y facturas;</li>
            <li>dar soporte y mantener la seguridad del servicio.</li>
          </ul>
          <p>
            <strong>No tenemos finalidades secundarias:</strong> no usamos sus datos para
            publicidad, mercadotecnia ni para elaborar perfiles, y no los vendemos.
          </p>
        </Section>

        <Section title="4. Transferencias y remisiones">
          <p>
            Sus datos pueden ser vistos por los administradores y supervisores de su empresa, según
            los permisos que ella defina. Los remitimos a proveedores que actúan como encargados
            bajo contrato: servidores de alojamiento en Estados Unidos, Resend (correos de la
            cuenta), y, si activa notificaciones, Google, Apple o el servicio de su navegador. Los
            mapas se cargan de OpenStreetMap y unpkg.com, que ven su dirección IP.
          </p>
          <p>
            No transferimos sus datos a terceros para sus propios fines, salvo cuando lo exija la
            ley o una autoridad competente, o en los demás casos en que la LFPDPPP no requiere su
            consentimiento.
          </p>
          <p>
            Sus datos se almacenan en Estados Unidos. Al usar el servicio desde México, se envían a
            ese país, donde los protegemos conforme a este aviso.
          </p>
        </Section>

        <Section title="5. Derechos ARCO">
          <p>
            Usted tiene derecho a <strong>Acceder</strong> a sus datos, <strong>Rectificarlos</strong>{" "}
            si son inexactos, <strong>Cancelarlos</strong> y <strong>Oponerse</strong> a su
            tratamiento. Para ejercerlos, envíe un correo a {mail} con:
          </p>
          <ul>
            <li>su nombre y el correo de su cuenta, para comunicarle la respuesta;</li>
            <li>un documento que acredite su identidad o, en su caso, la de su representante;</li>
            <li>una descripción clara del derecho que ejerce y de los datos de que se trata;</li>
            <li>cualquier documento que ayude a localizar sus datos.</li>
          </ul>
          <p>
            Le responderemos en un plazo máximo de 20 días hábiles y, si procede, haremos efectiva
            la solicitud dentro de los 15 días hábiles siguientes. Si los datos forman parte de los
            registros de su empleador, le ayudaremos a atenderla junto con él. También puede borrar
            su cuenta en Configuración → Eliminar cuenta, o como se indica en{" "}
            <Link to="/delete-account" className="text-primary underline">
              schedulingpilot.com/delete-account
            </Link>
            .
          </p>
        </Section>

        <Section title="6. Revocar su consentimiento y limitar el uso">
          <p>
            Puede revocar en cualquier momento su consentimiento para el uso de su rostro en
            Configuración → Mi cuenta → Eliminar mi rostro; se borra de inmediato. Para revocar otros
            consentimientos o limitar el uso o divulgación de sus datos, escriba a {mail}. Algunos
            datos deben conservarse para cumplir obligaciones laborales, fiscales o legales.
          </p>
        </Section>

        <Section title="7. Conservación">
          <p>
            Conservamos los datos mientras exista la cuenta. La plantilla de rostro se borra
            automáticamente en el primero de estos casos: usted deja de trabajar en la empresa (un
            administrador lo da de baja o usted sale de ella), usted o un administrador la quitan,
            pasan 3 años desde la última vez que se usó para checar, o se elimina su cuenta o la de
            la empresa. Un rostro enviado que sigue esperando la aprobación de un administrador se
            borra a los 30 días. Los
            registros de auditoría y las facturas se conservan después de eliminar una cuenta, por
            obligaciones legales y laborales. Las copias de respaldo se eliminan al reemplazarse.
          </p>
        </Section>

        <Section title="8. Cookies y almacenamiento local">
          <p>
            No usamos cookies de publicidad ni de rastreo. Solo guardamos en su dispositivo lo
            necesario para que el servicio funcione: su sesión, idioma, modo claro u oscuro y los
            ajustes de su estimación de ingresos, que nunca se envían a nosotros.
          </p>
        </Section>

        <Section title="9. Seguridad">
          <p>
            Todas las conexiones están cifradas (HTTPS), las contraseñas se guardan cifradas y el
            acceso se limita por empresa, departamento y rol. Si ocurre una vulneración de
            seguridad que afecte sus datos, se lo informaremos sin demora.
          </p>
        </Section>

        <Section title="10. Cambios a este aviso">
          <p>
            Publicaremos cualquier cambio en esta página con su nueva fecha y, si es importante,
            también le avisaremos en la aplicación o por correo, y pediremos de nuevo su
            consentimiento cuando la ley lo requiera.
          </p>
        </Section>

        <Section title="11. Autoridad">
          <p>
            Si considera que su derecho a la protección de datos personales ha sido vulnerado,
            puede acudir a la autoridad competente en materia de protección de datos personales en
            México, actualmente la Secretaría Anticorrupción y Buen Gobierno.
          </p>
        </Section>
      </LegalPage>
    </div>
  );
}
