"""Check release assets without external Python dependencies."""
from pathlib import Path
from struct import unpack
import unittest
from xml.etree import ElementTree
from zlib import crc32
import re

root = Path(__file__).resolve().parents[1] / "custom_components/tank_utility_ng"


class ReleaseAssetsTests(unittest.TestCase):
    def test_brand_pngs_have_valid_chunks(self):
        for filename, expected in (("icon.png",256),("icon@2x.png",512)):
            data=(root/"brand"/filename).read_bytes()
            self.assertEqual(data[:8],b"\x89PNG\r\n\x1a\n")
            at=8
            chunks=[]
            while at < len(data):
                self.assertGreaterEqual(len(data)-at,12)
                length=unpack(">I",data[at:at+4])[0]
                kind=data[at+4:at+8]
                finish=at+8+length
                self.assertLessEqual(finish+4,len(data))
                payload=data[at+8:finish]
                self.assertEqual(unpack(">I",data[finish:finish+4])[0],crc32(kind+payload))
                if kind==b"IHDR":
                    self.assertEqual(unpack(">II",payload[:8]),(expected,expected))
                chunks.append(kind)
                at=finish+4
            self.assertEqual(chunks[0],b"IHDR")
            self.assertIn(b"IDAT",chunks)
            self.assertEqual(chunks[-1],b"IEND")

    def test_every_gauge_tank_svg_exists_and_parses(self):
        gauge=(root/"frontend/tank-utility-ng-gauge.js").read_text()
        filenames=set(re.findall(r'file: "(propane-[^"]+\.svg)"',gauge))
        self.assertEqual(len(filenames),12)
        artwork=list((root/"frontend/tanks").rglob("*.svg"))
        self.assertEqual({path.name for path in artwork},filenames)
        for path in artwork:
            self.assertTrue(ElementTree.parse(path).getroot().tag.endswith("svg"))
