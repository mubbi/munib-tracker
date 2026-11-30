import { APP_NAME } from "@munib-tracker/shared/constants";
import { describe, expect, it } from "vitest";
import { localizedUrl } from "@/lib/seo";
import {
  faqNodes,
  graph,
  ORGANIZATION_ID,
  organizationSchema,
  SOFTWARE_ID,
  softwareApplicationSchema,
  WEBSITE_ID,
  websiteSchema,
} from "./structured-data";

describe("organizationSchema / websiteSchema", () => {
  it("describes the publisher once and links the site to it", () => {
    const org = organizationSchema();
    expect(org).toMatchObject({ "@type": "Organization", "@id": ORGANIZATION_ID, name: APP_NAME });
    expect(org.sameAs).toEqual(expect.arrayContaining([expect.stringContaining("github.com")]));

    const site = websiteSchema({ locale: "ur", description: "Site" });
    expect(site).toMatchObject({
      "@type": "WebSite",
      "@id": WEBSITE_ID,
      url: localizedUrl("/", "ur"),
      description: "Site",
      publisher: { "@id": ORGANIZATION_ID },
    });
  });
});

describe("softwareApplicationSchema", () => {
  const base = { locale: "en" as const, description: "App", slogan: "Tagline" };

  it("lists the translated features when given", () => {
    const features = ["Salah tracker", "Qaza planner"] as const;
    const app = softwareApplicationSchema({ ...base, featureList: features });
    expect(app).toMatchObject({ "@type": "SoftwareApplication", "@id": SOFTWARE_ID });
    expect(app.featureList).toEqual(["Salah tracker", "Qaza planner"]);
    expect(app.featureList).not.toBe(features);
  });

  it.each([
    ["no", undefined],
    ["an empty", []],
  ])("omits featureList for %s feature list", (_, featureList) => {
    const app = softwareApplicationSchema({ ...base, featureList });
    expect(app).not.toHaveProperty("featureList");
    expect(app.description).toBe("App");
    expect(app.slogan).toBe("Tagline");
  });
});

describe("faqNodes", () => {
  it("emits one FAQPage for visible FAQs", () => {
    const nodes = faqNodes([{ question: "Is it free?", answer: "Yes, **always**." }]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "Is it free?",
          acceptedAnswer: { "@type": "Answer", text: "Yes, always." },
        },
      ],
    });
  });

  it("emits nothing for a page without FAQs", () => {
    expect(faqNodes(undefined)).toEqual([]);
    expect(faqNodes([])).toEqual([]);
    expect(graph(...faqNodes(undefined))).toEqual({
      "@context": "https://schema.org",
      "@graph": [],
    });
  });
});
