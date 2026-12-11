import { CssBaseline, ThemeProvider } from "@mui/material";
import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "react-router/dom";
import "./index.css";
import { router } from "./routes";
import theme from "./theme";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <RouterProvider
        router={router}
        useTransitions={true}
        onError={(error, info) => {
          console.error("Router error:", error, info.location);
        }}
      />
    </ThemeProvider>
  </React.StrictMode>,
);
