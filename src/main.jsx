import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { installStoragePolyfill } from "./storagePolyfill.js";
import Perimeter from "./Perimeter.jsx";

installStoragePolyfill();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Perimeter />
  </StrictMode>
);
