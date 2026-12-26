import { createRoot } from 'react-dom/client';
import { embedded } from './environment';
import { Root } from './main';
import { startOdigoSound } from './sounds';

if (!embedded) startOdigoSound();
createRoot(document.getElementById('root')!).render(<Root />);
