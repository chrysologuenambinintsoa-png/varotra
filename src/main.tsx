import React from "react";
import ReactDOM from "react-dom/client";
import { PrintWindow } from "./PrintWindow";
import "./i18n";
import "@fortawesome/fontawesome-svg-core/styles.css";
import "./styles/theme.css";

import App from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {new URLSearchParams(window.location.search).has("printWindow") ? <PrintWindow /> : <App />}
  </React.StrictMode>,
);
