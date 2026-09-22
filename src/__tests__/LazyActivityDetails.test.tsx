import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LazyActivityDetails } from "../features/session-interaction/ui/LazyActivityDetails";

describe("LazyActivityDetails", () => {
  it("unmounts lazy children again when a details row closes", () => {
    render(
      <LazyActivityDetails className="row" summaryClassName="summary" summary="Large result">
        <pre>large hidden result body</pre>
      </LazyActivityDetails>,
    );

    const details = screen.getByText("Large result").closest("details") as HTMLDetailsElement;

    expect(screen.queryByText("large hidden result body")).toBeNull();

    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(screen.getByText("large hidden result body")).toBeInTheDocument();

    details.open = false;
    fireEvent(details, new Event("toggle"));
    expect(screen.queryByText("large hidden result body")).toBeNull();
  });

  it("keeps non-lazy children mounted", () => {
    render(
      <LazyActivityDetails className="row" summaryClassName="summary" summary="Pinned" lazy={false}>
        <pre>always mounted body</pre>
      </LazyActivityDetails>,
    );

    expect(screen.getByText("always mounted body")).toBeInTheDocument();
  });
});
