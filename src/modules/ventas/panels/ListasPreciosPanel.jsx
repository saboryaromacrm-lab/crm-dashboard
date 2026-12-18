import { Snackbar, Alert } from '@mui/material';
import { FullScreenLoader } from '@shared/components/FullScreenLoader/FullScreenLoader.jsx';
import { cx } from '@shared/utils/classNames.js';
import { ProductosProvider, useProductos } from '@modules/productos/context/ProductosContext.jsx';
import { MargenesPanel } from '@modules/productos/panels/MargenesPanel.jsx';
import { EspecialX3Panel } from '@modules/productos/panels/EspecialX3Panel.jsx';
import { ModalHost } from '@modules/productos/components/ModalHost.jsx';
import { Btn, s } from '@modules/productos/components/ui.jsx';
import { useSearchParams } from 'react-router-dom';
import { buscarListaX3 } from '@modules/productos/domain/especialX3.js';
import { VentasX3 } from './VentasX3.jsx';

/*
 * LISTAS DE PRECIOS, AHORA EN VENTAS (3/10/2026, pedido del dueño): la misma
 * pantalla que estaba en Compras (el mapa de markups producto × lista), con el
 * mismo permiso (`compras.productos`: muestra costos). No se reescribió: se
 * monta con su propio contexto de productos, sus ventanas y su aviso, igual
 * que dentro de Compras — una sola pantalla, en un solo lugar.
 */
function Contenido({ children, cargando = 'Cargando listas de precios…' }) {
  const { store, toastState, closeToast } = useProductos();
  if (!store.loaded) {
    if (store.loadError) {
      return (
        <div className={cx(s.callout, s.warn)} style={{ maxWidth: 640 }}>
          No se pudieron cargar los productos: <strong>{store.loadError}</strong>
          <div style={{ marginTop: 10 }}>
            <Btn variant="btn-primary" small onClick={() => store.refetch()}>Reintentar</Btn>
          </div>
        </div>
      );
    }
    return <FullScreenLoader label={cargando} />;
  }
  return (
    <>
      {children}
      <ModalHost />
      <Snackbar
        open={toastState.open}
        autoHideDuration={4000}
        onClose={closeToast}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        sx={{ zIndex: (theme) => theme.zIndex.modal + 50 }}
      >
        <Alert onClose={closeToast} severity={toastState.kind === 'err' ? 'error' : 'success'} variant="filled" sx={{ width: '100%' }}>
          {toastState.msg}
        </Alert>
      </Snackbar>
    </>
  );
}

export function ListasPreciosPanel() {
  return (
    <ProductosProvider panels={[]}>
      <Contenido><MargenesPanel /></Contenido>
    </ProductosProvider>
  );
}

/**
 * ESPECIAL X3 (15/12/2026): su propia sección, con el mismo contexto de productos.
 * Dos pestañas (18/12/2026): los productos de la lista y lo que se vendió con ella.
 */
export function EspecialX3VentasPanel() {
  return (
    <ProductosProvider panels={[]}>
      <Contenido cargando="Cargando la ESPECIAL X3…"><X3ConPestanas /></Contenido>
    </ProductosProvider>
  );
}

const PESTANAS_X3 = [['productos', 'Productos de la X3'], ['ventas', 'Ventas y estadísticas']];

function X3ConPestanas() {
  const { store } = useProductos();
  const [params, setParams] = useSearchParams();
  const x3 = buscarListaX3(store.state.listasCatalogo?.listas ?? []);
  const vista = params.get('vista') === 'ventas' && x3 ? 'ventas' : 'productos';
  const elegir = (v) => {
    const n = new URLSearchParams(params);
    if (v === 'productos') n.delete('vista'); else n.set('vista', v);
    setParams(n, { replace: true });
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--crm-space-4)' }}>
      {x3 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="tablist" aria-label="ESPECIAL X3">
          {PESTANAS_X3.map(([id, label]) => (
            <button
              key={id} type="button" role="tab" aria-selected={vista === id} className={s.badge} onClick={() => elegir(id)}
              style={{
                cursor: 'pointer', padding: '7px 14px', fontSize: 13, border: '1px solid var(--crm-color-border)',
                ...(vista === id ? { background: 'var(--crm-color-primary)', color: 'var(--crm-color-primary-contrast)', borderColor: 'var(--crm-color-primary)' } : {}),
              }}
            >{label}</button>
          ))}
        </div>
      )}
      {vista === 'ventas' ? <VentasX3 x3={x3} /> : <EspecialX3Panel />}
    </div>
  );
}
