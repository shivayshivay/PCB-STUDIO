"""S-expressions that keep quoted strings quoted."""
import re

class Q(str): pass

def parse(text):
    stack = [[]]
    for t in re.findall(r'"(?:\\.|[^"\\])*"|[()]|[^\s()"]+', text):
        if t == "(": stack.append([])
        elif t == ")": node = stack.pop(); stack[-1].append(node)
        else: stack[-1].append(Q(t[1:-1]) if t[0] == '"' else t)
    return stack[0][0]

def dump(n):
    if isinstance(n, list): return "(" + " ".join(map(dump, n)) + ")"
    return f'"{n}"' if isinstance(n, Q) else str(n)

def clean(s):  # escape user text for a quoted atom
    return Q(s.replace("\\", "\\\\").replace('"', '\\"').replace("\n", " "))
