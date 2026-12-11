import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { setupPwa } from "./lib/pwa";
import { setupNativeFetch } from "./lib/nativeFetch";

setupPwa();

void setupNativeFetch().then(() =>
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  ),
);
