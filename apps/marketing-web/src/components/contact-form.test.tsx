import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContactForm } from "@/components/contact-form";
import { renderWithIntl } from "@/test-support/intl";

function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Aisha" } });
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "aisha@example.com" } });
  fireEvent.change(screen.getByLabelText(/^Message/), { target: { value: "Salaam" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
}

describe("ContactForm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows translated validation messages", () => {
    renderWithIntl(<ContactForm />);
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(screen.getByText("Please enter your name.")).toBeInTheDocument();
    expect(screen.getByText("Please enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Please enter a message.")).toBeInTheDocument();
  });

  it("maps an API error code to catalog copy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: "server text", code: "rate_limited_email", limit: 2 },
          { status: 429 },
        ),
      ),
    );
    renderWithIntl(<ContactForm />);
    fillAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You have reached the limit of 2 messages per day for this email. Please try again tomorrow.",
    );
  });

  it("falls back to the generic message for an unknown error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "boom" }, { status: 500 })),
    );
    renderWithIntl(<ContactForm />);
    fillAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Please try again.",
    );
  });

  it("confirms a sent message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ok: true })),
    );
    renderWithIntl(<ContactForm />);
    fillAndSubmit();
    expect(await screen.findByRole("status")).toHaveTextContent("Message sent.");
  });

  it("maps other API error codes to their catalog copy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "x", code: "rate_limited_ip" }, { status: 429 })),
    );
    renderWithIntl(<ContactForm />);
    fillAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many messages from your network today. Please try again tomorrow.",
    );
  });

  it("uses the generic message when the per-email limit is missing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "x", code: "rate_limited_email" }, { status: 429 })),
    );
    renderWithIntl(<ContactForm />);
    fillAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Please try again.",
    );
  });

  it("sends the hidden honeypot field so bots can be rejected", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderWithIntl(<ContactForm />);
    const honeypot = container.querySelector('input[name="company"]');
    if (!honeypot) throw new Error("missing honeypot");
    fireEvent.change(honeypot, { target: { value: "Spam Inc" } });
    fillAndSubmit();
    await screen.findByRole("status");
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({ name: "Aisha", company: "Spam Inc" });
  });
});
