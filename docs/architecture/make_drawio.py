"""Generate equilibrium-aws.drawio (official AWS4 shapes) from the same layout as index.html.

Import the output into Lucidchart (File > Import > draw.io) or open it in draw.io / diagrams.net.
Run: python3 make_drawio.py
"""
from xml.sax.saxutils import escape

GROUP = ("points=[[0,0],[0.25,0],[0.5,0],[0.75,0],[1,0],[1,0.25],[1,0.5],[1,0.75],[1,1],[0.75,1],"
         "[0.5,1],[0.25,1],[0,1],[0,0.75],[0,0.5],[0,0.25]];outlineConnect=0;gradientColor=none;html=1;"
         "whiteSpace=wrap;fontSize=12;fontStyle=1;container=0;pointerEvents=0;collapsible=0;"
         "recursiveResize=0;shape=mxgraph.aws4.group;verticalAlign=top;align=left;spacingLeft=30;")
ICON = ("sketch=0;outlineConnect=0;fontColor=#232F3E;gradientColor=none;strokeColor=#ffffff;dashed=0;"
        "verticalLabelPosition=bottom;verticalAlign=top;align=center;html=1;fontSize=11;fontStyle=0;"
        "aspect=fixed;shape=mxgraph.aws4.resourceIcon;")
EDGE = "edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;endFill=1;fontSize=10;"

groups = [
    ("cloud", "AWS Cloud", 170, 20, 1080, 950,
     GROUP + "grIcon=mxgraph.aws4.group_aws_cloud_alt;strokeColor=#232F3E;fillColor=none;fontColor=#232F3E;"),
    ("region", "Region us-east-2 (Ohio)", 190, 64, 920, 890,
     GROUP + "grIcon=mxgraph.aws4.group_region;strokeColor=#00A4A6;fillColor=none;fontColor=#147EBA;dashed=1;"),
    ("vpc", "Default VPC", 210, 104, 880, 840,
     GROUP + "grIcon=mxgraph.aws4.group_vpc2;strokeColor=#8C4FFF;fillColor=none;fontColor=#AAB7B8;"),
    ("subnet", "Public subnets (2 AZs)", 230, 144, 840, 790,
     GROUP + "grIcon=mxgraph.aws4.group_security_group;grStroke=0;strokeColor=#7AA116;fillColor=#F2F6E8;fontColor=#248814;"),
    ("eks", "Amazon EKS: cluster equilibrium (Auto Mode, k8s 1.37) · 2 × EC2 nodes", 340, 184, 710, 726,
     "rounded=1;arcSize=1;html=1;whiteSpace=wrap;fillColor=#ffffff;strokeColor=#ED7100;strokeWidth=2;"
     "verticalAlign=top;align=left;spacingLeft=34;spacingTop=2;fontStyle=1;fontColor=#ED7100;"),
    ("ns-central", "namespace central", 360, 222, 670, 300,
     "rounded=1;arcSize=1;html=1;fillColor=none;dashed=1;strokeColor=#879196;verticalAlign=top;align=left;spacingLeft=8;fontStyle=1;"),
]
for i, h in enumerate("abc"):
    groups.append((f"ns-{h}", f"namespace hospital-{h}<br><font style='font-size:10px;font-weight:normal'>ingress: only central → :8000</font>",
                   360 + 230 * i, 548, 210, 290,
                   "rounded=1;arcSize=1;html=1;fillColor=none;dashed=1;strokeColor=#879196;verticalAlign=top;align=right;spacingRight=8;fontStyle=1;"))

def res(icon, color):
    return ICON + f"fillColor={color};resIcon=mxgraph.aws4.{icon};"

POD = ICON.replace("shape=mxgraph.aws4.resourceIcon;", "shape=mxgraph.aws4.container_1;") + "fillColor=#ED7100;strokeColor=none;"
DB = res("database", "#C925D1")
EBS = res("elastic_block_store", "#7AA116")
EXT = ("rounded=1;html=1;whiteSpace=wrap;fillColor=#F4F6F6;strokeColor=#5A6B7B;fontColor=#232F3E;fontSize=11;")

nodes = [
    ("users", "Hospital staff<br>(browser)", 50, 262, 56, 56, ICON.replace("shape=mxgraph.aws4.resourceIcon;", "shape=mxgraph.aws4.users;") + "fillColor=#232F3E;strokeColor=none;"),
    ("ec2", "", 1010, 188, 22, 22, res("ec2", "#ED7100")),
    ("eksicon", "", 344, 188, 24, 24, res("eks", "#ED7100")),
    ("nlb", "Network Load Balancer<br>public, :80", 250, 262, 56, 56, res("elastic_load_balancing", "#8C4FFF")),
    ("web", "website ×2<br>nginx + React build", 390, 262, 56, 56, POD),
    ("api", "backend-api<br>+ Analytical Amy", 560, 262, 56, 56, POD),
    ("watch", "Stockroom Sam<br>shortage-watcher", 730, 262, 56, 56, POD),
    ("scout", "Paranoid Pete<br>outbreak-scout", 900, 262, 56, 56, POD),
    ("pgc", "postgres-central<br>stock, requests", 730, 410, 56, 56, DB),
    ("ebsc", "EBS gp3 2 GiB", 870, 410, 56, 56, EBS),
    ("shell", "AWS CloudShell<br>operator (kubectl)", 1152, 380, 56, 56, res("cloudshell", "#E7157B")),
    ("llm", "OpenAI API<br>LLM + web search", 1270, 262, 96, 56, EXT),
    ("hub", "Docker Hub<br>elnimo9/* images", 1270, 470, 96, 56, EXT),
    ("voy", "Voyage AI<br>embeddings", 1270, 720, 96, 56, EXT),
]
for i, h in enumerate("abc"):
    x = 360 + 230 * i
    nodes += [
        (f"rag{h}", f"rag-hospital-{h}<br>FastAPI + LlamaIndex", x + 30, 612, 56, 56, POD),
        (f"pg{h}", f"pg-hospital-{h}<br>pgvector", x + 134, 612, 56, 56, DB),
        (f"ebs{h}", "EBS gp3 1 GiB", x + 134, 730, 56, 56, EBS),
    ]

AGT = "strokeColor=#E7157B;dashed=1;"
OUT = "strokeColor=#879196;dashed=1;dashPattern=1 3;"
STO = "strokeColor=#7AA116;"
edges = [
    ("users", "nlb", "HTTP", ""), ("nlb", "web", "", ""), ("web", "api", "/api, /auth", ""),
    ("api", "pgc", "SQL", ""), ("pgc", "ebsc", "", STO),
    ("watch", "pgc", "", AGT), ("scout", "pgc", "", AGT),
    ("api", "llm", "Analytical Amy", AGT), ("scout", "llm", "Paranoid Pete + web search", AGT),
    ("eks", "hub", "image pulls", OUT), ("shell", "eks", "kubectl", ""),
]
for h in "abc":
    edges += [("api", f"rag{h}", "POST /query :8000" if h == "b" else "", ""),
              (f"rag{h}", f"pg{h}", "", ""), (f"pg{h}", f"ebs{h}", "", STO),
              (f"rag{h}", "voy", "embed" if h == "c" else "", OUT)]

cells = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>']
for cid, label, x, y, w, h, style in groups + nodes:
    cells.append(f'<mxCell id="{cid}" value="{escape(label, {chr(34): "&quot;"})}" style="{style}" vertex="1" parent="1">'
                 f'<mxGeometry x="{x}" y="{y}" width="{w}" height="{h}" as="geometry"/></mxCell>')
for n, (s, t, label, style) in enumerate(edges):
    cells.append(f'<mxCell id="e{n}" value="{escape(label)}" style="{EDGE}{style}" edge="1" parent="1" source="{s}" target="{t}">'
                 '<mxGeometry relative="1" as="geometry"/></mxCell>')

xml = ('<mxfile host="app.diagrams.net"><diagram id="equilibrium-aws" name="Equilibrium on AWS">'
       '<mxGraphModel dx="1440" dy="990" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" '
       'fold="1" page="1" pageScale="1" pageWidth="1440" pageHeight="1000" math="0" shadow="0"><root>'
       + "".join(cells) + '</root></mxGraphModel></diagram></mxfile>\n')
open(__file__.rsplit("/", 1)[0] + "/equilibrium-aws.drawio", "w").write(xml)
print("wrote equilibrium-aws.drawio:", len(groups), "groups,", len(nodes), "icons,", len(edges), "edges")
