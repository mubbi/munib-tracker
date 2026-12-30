import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { buildLlmsTxt } from "@/lib/llms";
import { softwareApplicationSchema } from "@/lib/structured-data";
import { renderWithIntl } from "@/test-support/intl";
import DownloadPage from "./page";

const LISTING = "https://www.amazon.com/gp/mas/dl/android?p=app.munibtracker";

describe("Fire TV on the marketing site", () => {
  it("links the TV card to the Amazon Appstore listing", () => {
    renderWithIntl(<DownloadPage />);
    expect(screen.getByRole("link", { name: /Amazon Appstore · Fire TV/ })).toHaveAttribute(
      "href",
      `${LISTING}&ref=munib_download_tv`,
    );
    expect(screen.getByText(/^Fire TV: Fire OS 6/)).toBeInTheDocument();
  });

  it("lists it in the structured data and llms.txt", () => {
    const software = softwareApplicationSchema({ locale: "en", description: "d", slogan: "s" });
    expect(software.downloadUrl).toContain(LISTING);
    expect(software.operatingSystem).toContain("Fire OS");
    expect(buildLlmsTxt()).toContain(LISTING);
  });
});
