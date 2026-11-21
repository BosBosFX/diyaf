import { createContext } from 'react';

/** True while the device gate hides its subtree; portaled dialogs read it to stop acting (§17.2). */
export const GateBlockedContext = createContext(false);
