import { describe, expect, it } from "vitest";
import { zoomLinksIn } from "@/shared/schemas/online-class";

describe("zoomLinksIn: the Zoom meeting links in a message (#128, D10)", () => {
  it("finds a meeting link on zoom.us or any subdomain, with or without https://, without the punctuation after it", () => {
    expect(zoomLinksIn("Lecture today 10am: https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1.")).toEqual(["https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1"]);
    expect(zoomLinksIn("join (zoom.us/j/1234567890), see you")).toEqual(["https://zoom.us/j/1234567890"]);
    expect(zoomLinksIn("http://us02web.zoom.us/j/98765432109")).toEqual(["https://us02web.zoom.us/j/98765432109"]);
  });

  it("lists each link once, and both when there are two", () => {
    expect(zoomLinksIn("https://zoom.us/j/12345678901 again https://zoom.us/j/12345678901")).toEqual(["https://zoom.us/j/12345678901"]);
    expect(zoomLinksIn("lec https://zoom.us/j/12345678901 tut https://zoom.us/j/98765432109")).toHaveLength(2);
  });

  it("ignores links that aren't Zoom meetings", () => {
    const text = [
      "https://teams.microsoft.com/l/meetup-join/12345678901", "https://meet.google.com/abc-defg-hij", "https://zoom.us/my/lecturer",
      "https://zoom.us/rec/share/12345678901", "https://zoom.us.example.com/j/12345678901", "https://evilzoom.us/j/12345678901", "https://zoom.us/j/12",
    ].join(" ");
    expect(zoomLinksIn(text)).toEqual([]);
  });
});
