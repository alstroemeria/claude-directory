import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Geist, Geist_Mono } from "next/font/google";
import { cn } from "@/lib/utils";
import { TooltipProvider } from "@/components/ui/tooltip";
import { JotaiProvider } from "@/store/provider";
import { ThemeProvider } from "@/components/theme-provider";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Claude Directory",
  description: "Explore your ~/.claude directory — sessions, config, and an explain mode",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Extend under the iPhone notch/home bar; safe-area insets pad it back.
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={cn("font-sans antialiased", geist.variable, geistMono.variable)} suppressHydrationWarning>
      <body>
        <script
          // Apply the saved palette before paint so a Claude-palette user
          // doesn't flash the monochrome default. Mono = no attribute.
          // atomWithStorage persists JSON, so the value is quoted.
          dangerouslySetInnerHTML={{
            __html:
              "try{var p=localStorage.getItem('claude-directory-palette');if(p&&JSON.parse(p)==='claude'){document.documentElement.setAttribute('data-palette','claude')}}catch(e){}",
          }}
        />
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
          <JotaiProvider>
            <TooltipProvider>{children}</TooltipProvider>
          </JotaiProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
