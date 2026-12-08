/** Spanish for plans, prices, storage and add-ons: the pricing page, Subscription & Storage, and the platform's billing tools. See `@/lib/i18n`. */
export const billing: Record<string, string> = {
  // Plans as sold (names and descriptions come from the database)
  Starter: "Inicial",
  Professional: "Profesional",
  Business: "Negocio",
  Enterprise: "Empresarial",
  "Custom Enterprise": "Empresarial a la medida",
  "For small teams getting started.": "Para equipos pequeños que van empezando.",
  "For growing teams.": "Para equipos en crecimiento.",
  "For multi-department operations.": "Para operaciones con varios departamentos.",
  "For large teams.": "Para equipos grandes.",
  "Employees, storage and price set to fit.": "Empleados, almacenamiento y precio a tu medida.",

  // Public pricing
  "Simple pricing": "Precios sencillos",
  "Billing period": "Periodo de facturación",
  Monthly: "Mensual",
  Annual: "Anual",
  "Annual · 2 months free": "Anual · 2 meses gratis",
  Currency: "Moneda",
  USD: "USD",
  MXN: "MXN",
  "Card payments enabled": "Pagos con tarjeta activados",
  "Billed by invoice: bank transfer or cash": "Facturado: transferencia bancaria o efectivo",
  Recommended: "Recomendado",
  Custom: "A la medida",
  "/year": "/año",
  "/mo": "/mes",
  "You save {amount}": "Ahorras {amount}",
  "Employees to fit": "Empleados a tu medida",
  "Storage to fit": "Almacenamiento a tu medida",
  "{gb} storage": "{gb} de almacenamiento",
  "All features": "Todas las funciones",
  "Contact us": "Contáctanos",
  "Try free for {n} days": "Prueba gratis {n} días",
  "Get started": "Empezar",
  "Prices are before taxes, such as IVA in Mexico, which are added to the invoice.":
    "Los precios no incluyen impuestos, como el IVA en México, que se agregan a la factura.",
  "Every plan includes": "Todos los planes incluyen",
  "Need more storage?": "¿Necesitas más almacenamiento?",
  "Add storage to any plan. Add-ons are billed monthly and can be combined.":
    "Agrega almacenamiento a cualquier plan. Los complementos se cobran cada mes y se pueden combinar.",

  // Subscription & Storage
  "Subscription & Storage": "Suscripción y almacenamiento",
  "Plan, employees and storage for {name}.": "Plan, empleados y almacenamiento de {name}.",
  "Over your employee limit": "Superaste tu límite de empleados",
  "Legacy plan": "Plan anterior",
  Legacy: "Anterior",
  Price: "Precio",
  "Billing country": "País de facturación",
  "Not set": "Sin definir",
  "This plan is no longer sold. You keep it, at its current price and limits, until you change plans.":
    "Este plan ya no se vende. Lo conservas, con su precio y límites actuales, hasta que cambies de plan.",
  "You're billed by invoice, paid by bank transfer or cash. Prices are before taxes such as IVA. To change plans or billing period, contact us.":
    "Te facturamos y pagas por transferencia bancaria o en efectivo. Los precios no incluyen impuestos como el IVA. Para cambiar de plan o de periodo, contáctanos.",
  unlimited: "ilimitados",
  "Active and suspended members count. People who left do not.":
    "Cuentan los miembros activos y suspendidos. Quienes se fueron no cuentan.",
  Storage: "Almacenamiento",
  "Included with plan": "Incluido en el plan",
  "Add-ons": "Complementos",
  Complimentary: "Cortesía",
  "Total allowance": "Total disponible",
  "What uses it": "Qué lo ocupa",
  "1 file": "1 archivo",
  "{n} files": "{n} archivos",
  "Time clock slideshow pictures": "Imágenes de la presentación del reloj checador",
  "Storage counts uploaded files. Schedules, timecards and other records don't count.":
    "El almacenamiento cuenta los archivos subidos. Los horarios, tarjetas de tiempo y demás registros no cuentan.",
  "Storage add-ons": "Complementos de almacenamiento",
  "Billed monthly and combinable. We review each request and add it to your next invoice.":
    "Se cobran cada mes y se pueden combinar. Revisamos cada solicitud y la agregamos a tu próxima factura.",
  "Withdraw request": "Retirar solicitud",
  "Add storage": "Agregar almacenamiento",
  "Add storage…": "Agregar almacenamiento…",
  "Choose an amount": "Elige una cantidad",
  Request: "Solicitar",
  "Request sent.": "Solicitud enviada.",
  Plans: "Planes",
  "Ask to change plan": "Pedir cambio de plan",

  // Platform
  "Companies ask for more storage from their Subscription & Storage page. Approved add-ons count toward their allowance and should go on their next invoice.":
    "Las empresas piden más almacenamiento desde su página de Suscripción y almacenamiento. Los complementos aprobados suman a su capacidad y deben ir en su próxima factura.",
  "No requests.": "No hay solicitudes.",
  "Add-on prices (per month, before tax)": "Precios de complementos (por mes, sin impuestos)",
  "On sale": "A la venta",
  "Numbers only, please.": "Solo números, por favor.",
  "Pricing & storage": "Precio y almacenamiento",
  "Not set (USD)": "Sin definir (USD)",
  "Mexico (MXN)": "México (MXN)",
  "United States (USD)": "Estados Unidos (USD)",
  "Complimentary storage (GB)": "Almacenamiento de cortesía (GB)",
  "Included storage override (GB)": "Almacenamiento incluido a la medida (GB)",
  "Plan default": "El del plan",
  "Price override ({currency} per period)": "Precio a la medida ({currency} por periodo)",
  "Plan price": "Precio del plan",
  "Overrides are for Custom Enterprise and one-off deals. Mark paid charges the override, or else the plan price in this company's currency and period.":
    "Los valores a la medida son para Empresarial a la medida y acuerdos especiales. Marcar como pagado cobra el precio a la medida o, si no hay, el precio del plan en la moneda y periodo de esta empresa.",
  "None.": "Ninguno.",
  "Remove add-on": "Quitar complemento",
  "no storage set": "sin almacenamiento definido",
  "1 extra": "1 extra",
  "{n} extras": "{n} extras",
  "Custom price": "Precio a la medida",
  "Prices (before tax)": "Precios (sin impuestos)",
  "Not sold": "No se vende",
  "Blank means the plan isn’t sold that way. Annual is usually 10 × monthly (2 months free).":
    "En blanco significa que el plan no se vende así. El anual suele ser 10 × el mensual (2 meses gratis).",
  "Fallback price (USD / month), for plans with no prices above":
    "Precio de respaldo (USD / mes), para planes sin precios arriba",
  "Included storage (GB)": "Almacenamiento incluido (GB)",
  // Platform → plans
  "Delete the {name} plan? This can't be undone.":
    "¿Eliminar el plan {name}? No se puede deshacer.",
  "Old plans, no longer sold ({n})": "Planes anteriores, ya no se venden ({n})",
  "Kept for the companies still on them. Move those companies in the Storage Center, and pick a new trial plan below; then you can delete these.":
    "Se conservan para las empresas que siguen en ellos. Cambia esas empresas en el Centro de almacenamiento y elige abajo un nuevo plan de prueba; después podrás eliminarlos.",
  "1 company is on this plan": "1 empresa está en este plan",
  "{n} companies are on this plan": "{n} empresas están en este plan",
  "The free trial uses this plan": "La prueba gratis usa este plan",
  "Trial plan": "Plan de prueba",
  "Make this the recommended plan": "Hacer este el plan recomendado",
  "Edit prices": "Editar precios",
  "A new price applies to every company on this plan from its next invoice. Our terms promise 30 days' notice before a price goes up, so tell customers first.":
    "Un precio nuevo aplica a todas las empresas en este plan desde su próxima factura. Nuestros términos prometen 30 días de aviso antes de subir un precio, así que avisa primero a los clientes.",

  // Storage Management Center
  "Storage Management Center": "Centro de almacenamiento",
  "Files each company stores against what its plan and add-ons allow, and moving companies onto the new plans.":
    "Los archivos de cada empresa frente a lo que permiten su plan y complementos, y el cambio de empresas a los planes nuevos.",
  Stored: "Almacenado",
  "of {total} sold": "de {total} vendidos",
  "Over allowance": "Excedidas",
  "{n} at 80% or more": "{n} al 80% o más",
  "Limit enforced": "Límite aplicado",
  "of {n} companies": "de {n} empresas",
  "Add-on requests": "Solicitudes de complementos",
  "approve on Platform": "se aprueban en Plataforma",
  "Usage by company": "Uso por empresa",
  "Measured live. Last reconciled {when}; it runs every hour.":
    "Medido en vivo. Última conciliación: {when}; se hace cada hora.",
  "Measured live. Reconciliation runs every hour.":
    "Medido en vivo. La conciliación se hace cada hora.",
  "Reconcile now": "Conciliar ahora",
  "Enforce limit": "Aplicar límite",
  "Nothing here.": "Nada por aquí.",
  "{n} add-on request waiting": "{n} solicitud de complemento pendiente",
  "{size} uploading": "{size} subiéndose",
  "over since {date}": "excedida desde {date}",
  "Enforce storage limit for {name}": "Aplicar el límite de almacenamiento a {name}",
  "With the limit enforced, an upload that would go past the allowance is refused. Nothing already stored is deleted, and the company can still delete files. Storage counts uploaded files only; today that is the time clock slideshow pictures.":
    "Con el límite aplicado, se rechaza una subida que exceda la capacidad. No se borra nada de lo guardado y la empresa puede seguir borrando archivos. Solo cuentan los archivos subidos; hoy son las imágenes de la presentación del reloj checador.",
  "Move companies to the new plans": "Cambiar empresas a los planes nuevos",
  "Companies on a legacy plan or none, with the smallest new plan that fits their people and files today. Nothing changes until you press Move for a company. The new plan's employee limit applies from then on; nobody already in the company is removed.":
    "Empresas en un plan anterior o sin plan, con el plan nuevo más pequeño que hoy cubre a su gente y sus archivos. Nada cambia hasta que presionas Cambiar en una empresa. Desde ese momento aplica el límite de empleados del plan nuevo; no se quita a nadie que ya esté en la empresa.",
  Uses: "Usa",
  "Move to": "Cambiar a",
  "New price": "Precio nuevo",
  "Every company is on a current plan.": "Todas las empresas están en un plan vigente.",
  "New plan for {name}": "Plan nuevo para {name}",
  "Choose…": "Elegir…",
  fits: "le queda",
  "No standard plan fits; consider Custom Enterprise.":
    "Ningún plan estándar le queda; considera Empresarial a la medida.",
  "Has more people than this plan allows.": "Tiene más personas de las que permite este plan.",
  "Stores more than this plan includes.": "Guarda más de lo que incluye este plan.",
  "Set on the company": "Se define en la empresa",
  Move: "Cambiar",
  "Prices shown are in each company's billing currency and period. Moving a company doesn't send an invoice or tell the company; let them know first.":
    "Los precios están en la moneda y periodo de cada empresa. Cambiar una empresa no envía factura ni le avisa; avísale antes.",

  // Storage alerts for the company
  "Your plan includes no storage. Add storage to keep uploading.":
    "Tu plan no incluye almacenamiento. Agrega almacenamiento para seguir subiendo archivos.",
  "Uploads stop when storage is full.":
    "Las subidas se detienen cuando el almacenamiento se llena.",
  "Storage is full. New uploads are refused until you delete files or add storage.":
    "El almacenamiento está lleno. No se aceptan subidas nuevas hasta que borres archivos o agregues almacenamiento.",
  "You're over your storage allowance. Delete files or add storage.":
    "Excediste tu almacenamiento. Borra archivos o agrega almacenamiento.",
  "Storage is {pct}% full.": "El almacenamiento está al {pct}%.",

  "USD per month": "USD por mes",
  "USD per year": "USD por año",
  "MXN per month": "MXN por mes",
  "MXN per year": "MXN por año",
  "Pick a plan by team size and the features you need.": "Elige un plan según el tamaño de tu equipo y las funciones que necesitas.",
  "One tablet or time clock for the team, face or PIN": "Una tableta o reloj checador para todo el equipo, con rostro o PIN",
  "Compare features": "Comparar funciones",
  "Feature": "Función",
  "Included": "Incluido",
  "Not included": "No incluido",
  "All features, except:": "Todas las funciones, excepto:",
};
