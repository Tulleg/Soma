import { ScrollViewStyleReset } from "expo-router/html";
import type { ReactNode } from "react";

import { THEME_TOKENS } from "@/constants/theme";

export default function Root({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <title>Soma</title>
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, shrink-to-fit=no"
        />
        <ScrollViewStyleReset />
        <style dangerouslySetInnerHTML={{ __html: responsiveBackground }} />
      </head>
      <body>{children}</body>
    </html>
  );
}

const responsiveBackground = `
body {
  background-color: ${THEME_TOKENS.light.bgCanvas};
}
@media (prefers-color-scheme: dark) {
  body {
    background-color: ${THEME_TOKENS.dark.bgCanvas};
  }
}`;
