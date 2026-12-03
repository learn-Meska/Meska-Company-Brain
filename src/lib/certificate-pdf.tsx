/* eslint-disable jsx-a11y/alt-text -- react-pdf <Image> is not an HTML image and has no alt prop */
import "server-only";
import { readFileSync } from "fs";
import path from "path";
import { Document, Font, Image, Page, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { NAME_WIDTH, logoSize, nameFits, nameSize } from "./certificate";
import { pdfText } from "./pdf-text";

// The approved Meska certificate (src/assets/certificate-bg.jpg: Meska logo, titles, line and signatures),
// with the client's logo top right, the attendee's name, and two lines of wording, one page per attendee.

const fonts = path.join(process.cwd(), "src/fonts");
Font.register({ family: "DM Sans", fonts: [{ src: path.join(fonts, "dm-sans-latin-700-normal.ttf"), fontWeight: 700 }] });
Font.registerHyphenationCallback((w) => [w]);

// A4 landscape, the template's own proportions (2000 × 1414 px)
const W = 841.89;
const H = 595.28;

let background: Buffer | null = null;
const bg = () => (background ??= readFileSync(path.join(process.cwd(), "src/assets/certificate-bg.jpg")));

export type CertificateInput = {
  names: string[];
  line1: string;
  line2: string;
  logo: { data: Buffer; format: "png" | "jpg"; width: number; height: number } | null;
};

// Mirrors the Meska logo in the top left: same distance from the edge, same centre line, similar size.
const MESKA_LEFT = 59;
const MESKA_MIDDLE = 62;

function ClientLogo({ logo }: { logo: NonNullable<CertificateInput["logo"]> }) {
  const { width, height } = logoSize(logo.width, logo.height);
  return <Image src={{ data: logo.data, format: logo.format }} style={{ position: "absolute", top: MESKA_MIDDLE - height / 2, right: MESKA_LEFT, width, height }} />;
}

function Certificate({ name, line1, line2, logo }: { name: string; line1: string; line2: string; logo: CertificateInput["logo"] }) {
  const size = nameSize(name);
  return (
    <Page size={[W, H]} style={{ position: "relative", fontFamily: "DM Sans", fontWeight: 700, color: "#FFFFFF" }}>
      <Image src={{ data: bg(), format: "jpg" }} style={{ position: "absolute", top: 0, left: 0, width: W, height: H }} fixed />
      {logo && <ClientLogo logo={logo} />}
      <View style={{ position: "absolute", top: 214, left: (W - NAME_WIDTH) / 2, width: NAME_WIDTH, height: 104, justifyContent: "center" }}>
        <Text style={{ fontSize: size, textAlign: "center", lineHeight: nameFits(name) ? 1.15 : 1.05 }}>{name}</Text>
      </View>
      <Text style={{ position: "absolute", top: 395, left: 60, width: W - 120, fontSize: 17, textAlign: "center" }}>{line1}</Text>
      <Text style={{ position: "absolute", top: 419, left: 60, width: W - 120, fontSize: 17, textAlign: "center" }}>{line2}</Text>
    </Page>
  );
}

export function renderCertificates(input: CertificateInput) {
  const line1 = pdfText(input.line1);
  const line2 = pdfText(input.line2);
  return renderToBuffer(
    <Document title="Certificates of completion" author="Meska AI">
      {input.names.map((n, i) => (
        <Certificate key={i} name={pdfText(n)} line1={line1} line2={line2} logo={input.logo} />
      ))}
    </Document>,
  );
}
