import React from "react"
import { createPortal } from "react-dom"

/**
 * Where everything that opens over the table is drawn: on <body>. A menu or a
 * dialog inside a <table> is not valid HTML, and the frame round the table clips
 * and stacks what it holds.
 *
 * The wrapper is a grid root of its own, so the scoped stylesheet applies. It
 * has no box, and only hands down the type and the colour (Theme.css).
 */
export const GridPortal: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  createPortal(<div className="medicore-grid grid-portal">{children}</div>, document.body)
