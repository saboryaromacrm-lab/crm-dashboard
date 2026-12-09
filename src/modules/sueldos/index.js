import GroupsIcon from '@mui/icons-material/Groups';
import { defineModule } from '@core/modules/defineModule.js';
import { SueldosPage } from './pages/SueldosPage.jsx';
import { ImportarPage } from './pages/ImportarPage.jsx';
import { LocalesPage } from './pages/LocalesPage.jsx';

/**
 * SUELDOS — traído de la app de sueldos aparte (saboryaroma.com/sueldoscoff) el 9/12/2026, pedido del dueño.
 * Sus pantallas van en un marco (public/sueldos-pantallas); el servidor es crm-api/src/sueldos. Desde el 9/12/2026 la
 * app aparte se retiró: todo Sueldos vive acá y esas pantallas se editan en el ERP.
 * La clave `sueldos` no es de rol: la recibe en la sesión quien tiene acceso dado por el dueño en Sueldos → Usuarios
 * (crm-api/src/sueldos/acceso). El superadmin ve todo.
 */
export const sueldosModule = defineModule({
  id: 'sueldos',
  name: 'Sueldos',
  description: 'Fichas, liquidaciones, adelantos, aguinaldo, recibos y planilla de asistencias.',
  icon: GroupsIcon,
  enabled: true,
  basePath: '/sueldos',
  permissions: ['sueldos'],
  navigation: { showInSidebar: true, group: 'catalog', order: 52 },
  routes: [
    { path: '', Component: SueldosPage, handle: { crumb: 'Sueldos' } },
    // Traer todo de la app de sueldos (solo el superadmin: lo controla el servidor).
    { path: 'importar', Component: ImportarPage, handle: { crumb: 'Importar' } },
    // A qué sucursal de Resultados va el sueldo de cada local (solo el superadmin).
    { path: 'locales', Component: LocalesPage, handle: { crumb: 'Locales y sucursales' } },
  ],
});
