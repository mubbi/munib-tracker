import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithIntl } from "@/test-support/intl";
import { ContentPage, ContentSection, PageMasthead } from "./content-page";

const trail = () =>
  within(screen.getByRole("navigation", { name: "Breadcrumb" }))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

describe("PageMasthead", () => {
  it("labels the breadcrumb with the crumb first", () => {
    renderWithIntl(<PageMasthead path="/faq" crumb="FAQ" eyebrow="Help" title="Questions" />);
    expect(trail()).toEqual(["Home", "FAQ"]);
  });

  it("falls back to the eyebrow, then a string title", () => {
    const { unmount } = renderWithIntl(<PageMasthead path="/faq" eyebrow="Help" title="Q" />);
    expect(trail()).toEqual(["Home", "Help"]);
    unmount();
    renderWithIntl(<PageMasthead path="/faq" title="Questions" />);
    expect(trail()).toEqual(["Home", "Questions"]);
  });

  it("shows only Home for a rich title with no string label", () => {
    renderWithIntl(
      <PageMasthead
        path="/faq"
        title={
          <span>
            Rich <em>title</em>
          </span>
        }
      />,
    );
    expect(trail()).toEqual(["Home"]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("mt-10");
  });

  it("renders the eyebrow, intro and actions when given", () => {
    renderWithIntl(
      <PageMasthead
        path="/x"
        eyebrow="Eyebrow"
        title="Title"
        intro="Intro text"
        actions={<button type="button">Act</button>}
        className="extra"
      />,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("mt-3");
    expect(screen.getByText("Eyebrow", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("Intro text")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Act" })).toBeInTheDocument();
    expect(screen.getByRole("banner")).toHaveClass("extra");
  });

  it("omits the eyebrow, intro and actions when absent", () => {
    renderWithIntl(<PageMasthead path="/x" title="Title" />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.nextElementSibling).toBeNull();
    expect(h1.previousElementSibling).toBeNull();
  });
});

describe("ContentPage", () => {
  it("uses the narrow column by default", () => {
    const { container } = renderWithIntl(
      <ContentPage path="/terms" title="Terms">
        <ContentSection heading="Section">
          <p>Body</p>
        </ContentSection>
      </ContentPage>,
    );
    expect(container.querySelector("article")).toHaveClass("max-w-3xl");
    expect(screen.getByRole("heading", { level: 2, name: "Section" })).toBeInTheDocument();
    expect(screen.getByText("Body")).toBeInTheDocument();
  });

  it("widens the column on request", () => {
    const { container } = renderWithIntl(
      <ContentPage path="/terms" title="Terms" wide intro="Intro">
        <p>Body</p>
      </ContentPage>,
    );
    expect(container.querySelector("article")).toHaveClass("max-w-4xl");
    expect(screen.getByText("Intro")).toBeInTheDocument();
  });
});
