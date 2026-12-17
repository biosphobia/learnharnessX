"""Run with python3 curriculum/test_syllabus.py after regenerating both clients."""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class CoverageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.plan = json.loads((ROOT/'src/core/android-study/uec.json').read_text())
        cls.units = {unit['id']: unit for unit in cls.plan['syllabus']}

    def test_clients_and_source_agree(self):
        swift = (ROOT/'Coach.swiftpm/UECData.swift').read_text()
        embedded = swift.split('Data(#"""\n', 1)[1].split('\n"""#', 1)[0]
        self.assertEqual(json.loads(embedded), self.plan)
        self.assertEqual(self.plan['adaptive']+'\n'+self.plan['unitCheck'], (ROOT/'curriculum/adaptive.txt').read_text())
        self.assertEqual(self.plan['coach'], (ROOT/'curriculum/coach.txt').read_text())
        source = []
        for line in (ROOT/'curriculum/syllabus.tsv').read_text().splitlines():
            code, title, needs, minutes, row = line.split('|')
            source.append(dict(id=code, title=title, needs=needs.split(),
                               minutes=int(minutes), row=int(row)))
        self.assertEqual(source, self.plan['syllabus'])

    def test_stable_unique_ids_and_reference_rows(self):
        expected = {f'{prefix}{n}' for prefix, size in
                    [('M', 40), ('P', 20), ('I', 14), ('J', 5)]
                    for n in range(1, size + 1)}
        self.assertEqual(set(self.units), expected)
        self.assertEqual(len(self.plan['syllabus']), len(expected))
        for code, unit in self.units.items():
            with self.subTest(unit=code):
                self.assertTrue(unit['title'].strip())
                self.assertTrue(0 < unit['minutes'] <= 60)
                self.assertIn(unit['row'], {*range(1, 55), 57, 58, 60, 61, 62, 63, 64})
                if code[0] != 'M':
                    subject = dict(P='Physics', I='Informatics', J='日本語')[code[0]]
                    self.assertTrue(self.plan['rows'][unit['row']]['partner'].startswith(subject))

    def test_all_clusters_reachable_from_first_principles(self):
        reachable = set()
        while len(reachable) < len(self.units):
            ready = {code for code, unit in self.units.items()
                     if set(unit['needs']) <= reachable} - reachable
            self.assertTrue(ready, f"Unreachable units {self.units.keys() - reachable}")
            reachable.update(ready)
        # Derivation and applications each have a route back to pre-calculus.
        for code in ['M17', 'M18', 'M19', 'M20', 'M22', 'M27', 'M36']:
            stack, seen = [code], set()
            while stack:
                current = stack.pop()
                seen.add(current)
                stack.extend(set(self.units[current]['needs']) - seen)
            self.assertTrue({'M1', 'M7', 'M14', 'M15', 'M16'} <= seen)


if __name__ == '__main__':
    unittest.main()
