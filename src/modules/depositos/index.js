import AccountBalanceIcon from '@mui/icons-material/AccountBalance';
import { defineModule } from '@core/modules/defineModule.js';
import { depositos } from '@core/services/depositos.js';
import { DepositosPage } from './pages/DepositosPage.jsx';

/**
 * DEPÓSITOS — manifiesto del módulo (0262).
 * ============================================================================
 * Lo ve el colaborador que deposita (`depositos.hacer`) y el dueño, que los
 * pide y los controla con el Cash Flow. El número del menú es lo que le toca
 * a cada uno: depositar, o controlar y resolver.
 */
export const depositosModule = defineModule({
  id: 'depositos',
  name: 'Depósitos',
  description: 'Depósitos a proveedores que hace el colaborador, con la foto del comprobante.',
  icon: AccountBalanceIcon,
  enabled: true,
  basePath: '/depositos',
  permissions: ['depositos.hacer', 'gerencia.cashflow'],
  navigation: {
    showInSidebar: true,
    group: 'catalog',
    order: 27,
    badgeCount: () => depositos.count(),
    badgeSubscribe: (listener) => depositos.subscribe(listener),
  },
  routes: [
    { path: '', Component: DepositosPage, handle: { crumb: 'Depósitos' } },
  ],
});
