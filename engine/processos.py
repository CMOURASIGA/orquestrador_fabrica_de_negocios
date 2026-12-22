"""Modelagem BPMN 2.0 descritiva, sem execução. Subconjunto local de eventos, tarefas e gateways exclusivos."""
import re, math, unicodedata, xml.etree.ElementTree as ET
from collections import defaultdict, deque

BPMN='http://www.omg.org/spec/BPMN/20100524/MODEL'
DI='http://www.omg.org/spec/BPMN/20100524/DI'
DC='http://www.omg.org/spec/DD/20100524/DC'
DDI='http://www.omg.org/spec/DD/20100524/DI'
for prefix,ns in [('bpmn',BPMN),('bpmndi',DI),('dc',DC),('di',DDI)]:ET.register_namespace(prefix,ns)
TYPES={'start':'startEvent','task':'task','decision':'exclusiveGateway','end':'endEvent'}
def clean_text(v,max_len,required=False):
    if not isinstance(v,str) or len(v)>max_len or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f]',v):raise ValueError('Campo de texto inválido.')
    v=v.strip()
    if required and not v:raise ValueError('Preencha o campo obrigatório.')
    return v

def validate(graph):
    if not isinstance(graph,dict):raise ValueError('Modelo inválido.')
    title=clean_text(graph.get('title',''),200,True);mode=graph.get('mode')
    if mode not in ('AS IS','TO BE'):raise ValueError('Escolha AS IS ou TO BE.')
    nodes=graph.get('nodes');edges=graph.get('edges')
    if not isinstance(nodes,list) or not 2<=len(nodes)<=60 or not isinstance(edges,list) or not 1<=len(edges)<=120:raise ValueError('Modelo deve conter de 2 a 60 elementos e de 1 a 120 conexões.')
    ns=[];seen=set()
    for n in nodes:
        if not isinstance(n,dict):raise ValueError('Elemento inválido.')
        key=n.get('id');kind=n.get('type')
        if not isinstance(key,str) or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,47}',key) or key in seen or kind not in TYPES:raise ValueError('Identificador duplicado ou tipo de elemento inválido.')
        seen.add(key);ns.append({'id':key,'type':kind,'name':clean_text(n.get('name',''),160,True),'role':clean_text(n.get('role',''),160),'evidence':clean_text(n.get('evidence',''),1000)})
    starts=[n['id'] for n in ns if n['type']=='start'];ends={n['id'] for n in ns if n['type']=='end'}
    if len(starts)!=1 or not ends:raise ValueError('Use exatamente um início e pelo menos um fim.')
    ins=defaultdict(list);outs=defaultdict(list);es=[];pairs=set()
    for e in edges:
        if not isinstance(e,dict):raise ValueError('Conexão inválida.')
        a,b=e.get('from'),e.get('to');label=clean_text(e.get('label',''),160)
        if not isinstance(a,str) or not isinstance(b,str) or a not in seen or b not in seen or a==b or (a,b) in pairs:raise ValueError('Conexão duplicada, inexistente ou autorreferente.')
        pairs.add((a,b));ins[b].append(a);outs[a].append(b);es.append({'from':a,'to':b,'label':label})
    for n in ns:
        k=n['id'];kind=n['type'];incoming=len(ins[k]);outgoing=len(outs[k])
        if kind=='start' and (incoming or outgoing!=1):raise ValueError('Início deve ter uma saída e nenhuma entrada.')
        if kind=='end' and (not incoming or outgoing):raise ValueError('Fim deve ter entrada e nenhuma saída.')
        if kind=='task' and (not incoming or outgoing!=1):raise ValueError('Tarefa deve ter entrada e uma saída; use decisão para ramificar.')
        if kind=='decision':
            if not incoming or not outgoing or (incoming==1 and outgoing==1):raise ValueError('Decisão deve dividir ou reunir fluxos.')
            labels=[e['label'].casefold() for e in es if e['from']==k]
            if outgoing>1 and (not all(labels) or len(set(labels))!=len(labels)):raise ValueError('Identifique condições distintas nas saídas da decisão.')
    def reachable(initial,links):
        visited=set(initial);todo=deque(initial)
        while todo:
            for x in links[todo.popleft()]:
                if x not in visited:visited.add(x);todo.append(x)
        return visited
    if reachable(starts,outs)!=seen or reachable(ends,ins)!=seen:raise ValueError('Há elemento inacessível ou sem caminho para um fim.')
    result={'title':title,'mode':mode,'nodes':ns,'edges':es}
    if 'lanes' in graph:
        lanes=graph['lanes'];assigned=set();lane_ids=set();clean=[]
        if not isinstance(lanes,list) or not 1<=len(lanes)<=30:raise ValueError('Raias inválidas.')
        for lane in lanes:
            k=lane.get('id');members=lane.get('nodes');b=lane.get('bounds')
            if not isinstance(k,str) or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,47}',k) or k in lane_ids or not isinstance(members,list) or len(members)!=len(set(members)) or not set(members)<=seen or assigned.intersection(members):raise ValueError('Raias ou elementos duplicados.')
            lane_ids.add(k);assigned.update(members)
            clean.append({'id':k,'name':clean_text(lane.get('name',''),160,True),'nodes':members,'bounds':{a:coordinate(b[a],positive=a in ('w','h')) for a in ('x','y','w','h')}})
        result['lanes']=clean
        if 'pool' in graph:
            b=graph['pool'];result['pool']={a:coordinate(b[a],positive=a in ('w','h')) for a in ('x','y','w','h')}
    if 'positions' in graph:
        pos=graph['positions']
        if not isinstance(pos,dict) or not set(pos)<=seen:raise ValueError('Posições inválidas.')
        result['positions']={k:{a:coordinate(v[a],positive=a in ('w','h')) for a in ('x','y','w','h')} for k,v in pos.items()}
    if 'routes' in graph:
        routes=graph['routes']
        if not isinstance(routes,dict) or not set(routes)<={a+'>'+b for a,b in pairs}:raise ValueError('Rotas inválidas.')
        if any(not isinstance(v,list) or not 2<=len(v)<=100 for v in routes.values()):raise ValueError('Rotas inválidas.')
        result['routes']={k:[(coordinate(x[0]),coordinate(x[1])) for x in v] for k,v in routes.items()}
    return result

def coordinate(x,positive=False):
    if type(x) not in (int,float) or not math.isfinite(x) or abs(x)>100000 or (positive and x<=0):raise ValueError('Coordenada inválida.')
    return x

def manual_mode(title):
    if not re.search(r'valida|modelag|prepara',title,re.I):return None
    if re.search(r'\bAS[ -]IS\b',title,re.I):return 'AS IS'
    if re.search(r'\bTO[ -]BE\b',title,re.I):return 'TO BE'
    return None

def check_known_return(graph,source):
    # A conservative blocker only for explicit reattendance/return wording; no semantic certification.
    if not re.search(r'(?i)(?:programar|reagendar|agendar)\s+(?:um\s+)?(?:novo atendimento|retorno)',source):return
    if not re.search(r'(?i)\b(?:se|caso)\b.{0,250}(?:pe[çc]as|n[aã]o resolv|n[aã]o consiga)',source):return
    g=validate(graph);out=defaultdict(list)
    for e in g['edges']:out[e['from']].append(e['to'])
    def reaches(start,target):
        seen=set();todo=[start]
        while todo:
            k=todo.pop()
            if k==target:return True
            if k not in seen:seen.add(k);todo.extend(out[k])
        return False
    if not any(n['type']=='decision' and len(out[n['id']])>1 and any(reaches(x,n['id']) for x in out[n['id']]) for n in g['nodes']):raise ValueError('O mapa aprovado descreve retorno de atendimento. Represente a decisão, as condições e o ciclo de retorno antes de validar.')

def layout(g):
    # Deterministic layered diagram, no claim of optimal routing.
    start=next(n['id'] for n in g['nodes'] if n['type']=='start');links=defaultdict(list)
    for e in g['edges']:links[e['from']].append(e['to'])
    levels={start:0};todo=deque([start])
    while todo:
        a=todo.popleft()
        for b in links[a]:
            if b not in levels:levels[b]=levels[a]+1;todo.append(b)
    ranks=defaultdict(int);bounds={}
    for n in g['nodes']:
        k=n['id'];level=levels[k];r=ranks[level];ranks[level]+=1
        w,h=(140,80) if n['type']=='task' else (50,50) if n['type']=='decision' else (36,36)
        bounds[k]={'x':50+level*225,'y':65+r*145+(80-h)/2,'w':w,'h':h}
    bounds.update(g.get('positions',{}))
    return bounds


def organize(graph):
    """Deterministic compact layout. Only BPMN diagram geometry is modified."""
    import heapq, itertools
    g=validate(graph);nodes={n['id']:n for n in g['nodes']}
    outgoing=defaultdict(list);incoming=defaultdict(list)
    for e in g['edges']:outgoing[e['from']].append(e['to']);incoming[e['to']].append(e['from'])
    # Main path: nearest reachable end, not a traversal of the rework cycle.
    distance={k:0 for k,n in nodes.items() if n['type']=='end'};q=deque(distance)
    while q:
        k=q.popleft()
        for a in incoming[k]:
            if a not in distance:distance[a]=distance[k]+1;q.append(a)
    k=next(k for k,n in nodes.items() if n['type']=='start');spine=[k]
    while distance[k]:
        k=min((x for x in outgoing[k] if distance[x]<distance[k]),key=lambda x:(distance[x],x));spine.append(k)
    order=list(spine);seen=set(spine)
    # Append branches in actual graph order, respecting the decision that introduced them.
    q=deque(spine)
    while q:
        a=q.popleft()
        for b in outgoing[a]:
            if b not in seen:seen.add(b);order.append(b);q.append(b)
    cols=min(4,max(2,math.ceil(math.sqrt(len(nodes)*1.4))))
    dx,dy=320,280;pos={};x0=200 if g.get('lanes') else 160
    def cell(k,col,row,offset=0):
        n=nodes[k];w,h=(200,120) if n['type']=='task' else (80,80) if n['type']=='decision' else (40,40)
        # center aligned on the 20 px routing grid
        cx=x0+col*dx;cy=offset+160+row*dy
        pos[k]={'x':cx-w//2,'y':cy-h//2,'w':w,'h':h}
    if g.get('lanes'):
        # Keep existing lane membership exactly as recorded, including unassigned nodes.
        assigned={k for l in g['lanes'] for k in l['nodes']};y=80
        groups=[(l,[k for k in order if k in l['nodes']]) for l in g['lanes']]
        for lane,members in groups:
            rows=max(1,math.ceil(len(members)/cols))
            for i,k in enumerate(members):
                row,col=divmod(i,cols);cell(k,col if row%2==0 else cols-1-col,row,y)
            lane['bounds']={'x':60,'y':y,'w':x0+(cols-1)*dx+220-60,'h':rows*dy+80};y+=lane['bounds']['h']
        for i,k in enumerate(x for x in order if x not in assigned):
            row,col=divmod(i,cols);cell(k,col,row,y)
        if 'pool' in g:g['pool']={'x':30,'y':80,'w':x0+(cols-1)*dx+220-30,'h':y-80}
    else:
        # Snake across a compact grid. Return branches occupy separate rows rather than lengthening the main strip.
        for i,k in enumerate(spine):
            row,col=divmod(i,cols);cell(k,col if row%2==0 else cols-1-col,row)
        for i,k in enumerate(order[len(spine):],start=len(spine)):
            row,col=divmod(i,cols);cell(k,col if row%2==0 else cols-1-col,row)
    # Grid orthogonal router with obstacle padding, bend and shared-track penalties.
    # Port centers are valid on rectangles, diamonds and circular events.
    step=20
    def grid(x,y):return (round(x/step),round(y/step))
    blocked=set();ports={}
    dirs=((1,0),(0,1),(-1,0),(0,-1))
    for k,b in pos.items():
        x,y=grid(b['x'],b['y']);r,t=grid(b['x']+b['w'],b['y']+b['h']);cx,cy=(x+r)//2,(y+t)//2
        blocked.update((i,j) for i in range(x,r+1) for j in range(y,t+1))
        ports[k]=[((r,cy),(r+1,cy),0),((cx,t),(cx,t+1),1),((x,cy),(x-1,cy),2),((cx,y),(cx,y-1),3)]
    maxx=max(grid(b['x']+b['w'],0)[0] for b in pos.values())+8
    maxy=max(grid(0,b['y']+b['h'])[1] for b in pos.values())+8
    used=defaultdict(int);vertices=defaultdict(int);routes={};spine_edges=set(zip(spine,spine[1:]))
    def segment(a,b):return tuple(sorted((a,b)))
    def route(source,target):
        destinations={outer:(anchor,d) for anchor,outer,d in ports[target] if outer not in blocked}
        starts=[(anchor,outer,d) for anchor,outer,d in ports[source] if outer not in blocked]
        heap=[];cost={};parent={};origins={};serial=itertools.count()
        def heuristic(x,y):return min(abs(x-a)+abs(y-b) for a,b in destinations)*10
        for anchor,outer,d in starts:
            st=(*outer,d);v=10+used[segment(anchor,outer)]*400
            if v<cost.get(st,float('inf')):
                cost[st]=v;origins[st]=anchor;heapq.heappush(heap,(v+heuristic(*outer),v,next(serial),st))
        goal=None;best=float('inf');end_anchor=None
        while heap:
            estimate,v,_,state=heapq.heappop(heap)
            if estimate>=best:break
            if cost.get(state)!=v:continue
            x,y,d=state
            if (x,y) in destinations:
                anchor,td=destinations[(x,y)];score=v+10+(0 if (d+2)%4==td else 15)+used[segment((x,y),anchor)]*400
                if score<best:best=score;goal=state;end_anchor=anchor
            for nd,(dx_,dy_) in enumerate(dirs):
                nx,ny=x+dx_,y+dy_
                if not 0<=nx<=maxx or not 0<=ny<=maxy or (nx,ny) in blocked:continue
                if nd==(d+2)%4:continue
                val=v+10+(15 if nd!=d else 0)+400*used[segment((x,y),(nx,ny))]+18*vertices[(nx,ny)]
                nxt=(nx,ny,nd)
                if val<cost.get(nxt,float('inf')):
                    cost[nxt]=val;parent[nxt]=state;heapq.heappush(heap,(val+heuristic(nx,ny),val,next(serial),nxt))
        if goal is None:raise ValueError('Não foi possível organizar todas as conexões sem atravessar elementos. O rascunho foi preservado.')
        path=[end_anchor];st=goal
        while True:
            path.append(st[:2])
            if st not in parent:path.append(origins[st]);break
            st=parent[st]
        path.reverse()
        for a,b in zip(path,path[1:]):used[segment(a,b)]+=1
        for a in path[1:-1]:vertices[a]+=1
        compact=[path[0]]
        for a,b,c in zip(path,path[1:],path[2:]):
            if (a[0]==b[0]==c[0]) or (a[1]==b[1]==c[1]):continue
            compact.append(b)
        compact.append(path[-1]);return [(x*step,y*step) for x,y in compact]
    for e in sorted(g['edges'],key=lambda e:((e['from'],e['to']) not in spine_edges,order.index(e['from']),order.index(e['to']))):
        routes[e['from']+'>'+e['to']]=route(e['from'],e['to'])
    g['positions']=pos;g['routes']=routes
    return validate(g)


def with_role_lanes(graph):
    g=validate(graph)
    if g.get('lanes'):return g
    roles=list(dict.fromkeys(n['role'] or 'Papel a confirmar' for n in g['nodes'] if n['type'] in ('task','decision')))
    if not roles:return g
    coords=layout(g);first=roles[0];last=roles[-1];members={r:[] for r in roles}
    max_x=max(v['x']+v['w'] for v in coords.values())+100
    for n in g['nodes']:
        role=n['role'] if n['role'] in members else first if n['type']=='start' else last if n['type']=='end' else 'Papel a confirmar'
        if role not in members:members[role]=[];roles.append(role)
        members[role].append(n['id'])
    lanes=[]
    for i,role in enumerate(roles):
        y=60+i*160
        # Keep the original order of layers, distribute same-layer elements within lane.
        for j,k in enumerate(members[role]):
            coords[k]['x']+=80
            coords[k]['y']=y+42+(j%2)*36
        lanes.append({'id':'Lane_'+str(i+1),'name':role,'nodes':members[role],'bounds':{'x':60,'y':y,'w':max_x+80,'h':160}})
    g['positions']=coords;g['lanes']=lanes;g['pool']={'x':30,'y':60,'w':max_x+110,'h':160*len(lanes)}
    return validate(g)


def diagram_labels(g,coords=None):
    """Place external names and conditions beside free sections of the actual routes."""
    import textwrap
    coords=coords or layout(g);routes=g.get('routes',{})
    if not routes:return {'nodes':{},'edges':{}}
    shapes=list(coords.values());segments=[(a,b) for pts in routes.values() for a,b in zip(pts,pts[1:])]
    occupied=[];result={'nodes':{},'edges':{}}
    def overlaps(a,b,pad=4):
        return a['x']<b['x']+b['w']+pad and a['x']+a['w']+pad>b['x'] and a['y']<b['y']+b['h']+pad and a['y']+a['h']+pad>b['y']
    line_boxes=[{'x':min(a[0],b[0])-2,'y':min(a[1],b[1])-2,'w':abs(a[0]-b[0])+4,'h':abs(a[1]-b[1])+4} for a,b in segments]
    def assign(group,key,text,candidate_builder,width=26):
        lines=textwrap.wrap(text,width=width) or ['']
        w=max(54,min(192,max(map(len,lines))*7+10));h=15*len(lines)+5
        options=[{'x':x,'y':y,'w':w,'h':h} for x,y in candidate_builder(w,h)]
        if not options:return
        def score(r):
            return (sum(overlaps(r,b) for b in shapes)*1000+sum(overlaps(r,b,1) for b in line_boxes)*25+sum(overlaps(r,b) for b in occupied)*100,options.index(r))
        r=min(options,key=score);occupied.append(r);result[group][key]=dict(r,lines=lines)
    for n in g['nodes']:
        if n['type']=='task':continue
        b=coords[n['id']];x,y,w,h=(b[k] for k in ('x','y','w','h'));cx=x+w/2;cy=y+h/2
        def spots(lw,lh):
            for gap in (8,24,40):
                yield cx-lw/2,y+h+gap;yield cx-lw/2,y-lh-gap
                yield x+w+gap,cy-lh/2;yield x-lw-gap,cy-lh/2
                yield x+w+gap,y+h+gap;yield x-lw-gap,y+h+gap
                yield x+w+gap,y-lh-gap;yield x-lw-gap,y-lh-gap
        assign('nodes',n['id'],n['name'],spots)
    for e in g['edges']:
        key=e['from']+'>'+e['to'];pts=routes.get(key)
        if not e['label'] or not pts:continue
        ss=sorted(zip(pts,pts[1:]),key=lambda ab:abs(ab[1][0]-ab[0][0])+abs(ab[1][1]-ab[0][1]),reverse=True)
        def spots(lw,lh):
            for a,b in ss:
                for t in (.5,.32,.68):
                    x=a[0]+(b[0]-a[0])*t;y=a[1]+(b[1]-a[1])*t
                    if a[1]==b[1]:
                        yield x-lw/2,y-lh-6;yield x-lw/2,y+6
                    elif a[0]==b[0]:
                        yield x+6,y-lh/2;yield x-lw-6,y-lh/2
                    else:yield x+6,y+6
        assign('edges',key,e['label'],spots)
    return result


def export_xml(graph):
    g=validate(graph);coords=layout(g);labels=diagram_labels(g,coords);ids={n['id']:'Node_'+n['id'] for n in g['nodes']}
    root=ET.Element('{'+BPMN+'}definitions',{'id':'Definitions_1','targetNamespace':'urn:consultservices:fdn:bpmn'})
    p=ET.SubElement(root,'{'+BPMN+'}process',{'id':'Process_1','name':g['title'],'isExecutable':'false'})
    ET.SubElement(p,'{'+BPMN+'}documentation').text='Rascunho descritivo '+g['mode']+'; não implica aprovação nem execução.'
    if g.get('lanes'):
        ls=ET.SubElement(p,'{'+BPMN+'}laneSet',{'id':'LaneSet_1'})
        for lane in g['lanes']:
            ln=ET.SubElement(ls,'{'+BPMN+'}lane',{'id':lane['id'],'name':lane['name']})
            for k in lane['nodes']:ET.SubElement(ln,'{'+BPMN+'}flowNodeRef').text=ids[k]
    for n in g['nodes']:
        k=n['id'];node=ET.SubElement(p,'{'+BPMN+'}'+TYPES[n['type']],{'id':ids[k],'name':n['name']})
        if n['role'] or n['evidence']:ET.SubElement(node,'{'+BPMN+'}documentation').text='Papel: '+n['role']+'\nEvidência/hipótese: '+n['evidence']
        for i,e in enumerate(g['edges'],1):
            if e['to']==k:ET.SubElement(node,'{'+BPMN+'}incoming').text='Flow_'+str(i)
        for i,e in enumerate(g['edges'],1):
            if e['from']==k:ET.SubElement(node,'{'+BPMN+'}outgoing').text='Flow_'+str(i)
    for i,e in enumerate(g['edges'],1):
        attr={'id':'Flow_'+str(i),'sourceRef':ids[e['from']],'targetRef':ids[e['to']]}
        if e['label']:attr['name']=e['label']
        ET.SubElement(p,'{'+BPMN+'}sequenceFlow',attr)
    plane_id='Process_1'
    if g.get('lanes') and g.get('pool'):
        collaboration=ET.SubElement(root,'{'+BPMN+'}collaboration',{'id':'Collaboration_1'})
        ET.SubElement(collaboration,'{'+BPMN+'}participant',{'id':'Participant_1','name':g['title'],'processRef':'Process_1'});plane_id='Collaboration_1'
    plane=ET.SubElement(ET.SubElement(root,'{'+DI+'}BPMNDiagram',{'id':'Diagram_1'}),'{'+DI+'}BPMNPlane',{'id':'Plane_1','bpmnElement':plane_id})
    if g.get('pool') and g.get('lanes'):
        r=g['pool'];sh=ET.SubElement(plane,'{'+DI+'}BPMNShape',{'id':'Participant_di','bpmnElement':'Participant_1','isHorizontal':'true'})
        ET.SubElement(sh,'{'+DC+'}Bounds',dict(x=str(r['x']),y=str(r['y']),width=str(r['w']),height=str(r['h'])))
    for lane in g.get('lanes',[]):
        r=lane['bounds'];sh=ET.SubElement(plane,'{'+DI+'}BPMNShape',{'id':'Shape_'+lane['id'],'bpmnElement':lane['id'],'isHorizontal':'true'})
        ET.SubElement(sh,'{'+DC+'}Bounds',dict(x=str(r['x']),y=str(r['y']),width=str(r['w']),height=str(r['h'])))
    for n in g['nodes']:
        k=n['id'];r=coords[k];shape=ET.SubElement(plane,'{'+DI+'}BPMNShape',{'id':'Shape_'+k,'bpmnElement':ids[k]})
        ET.SubElement(shape,'{'+DC+'}Bounds',dict(x=str(r['x']),y=str(r['y']),width=str(r['w']),height=str(r['h'])))
        if k in labels['nodes']:
            label=ET.SubElement(shape,'{'+DI+'}BPMNLabel');b=labels['nodes'][k];ET.SubElement(label,'{'+DC+'}Bounds',dict(x=str(b['x']),y=str(b['y']),width=str(b['w']),height=str(b['h'])))
    for i,e in enumerate(g['edges'],1):
        a,b=coords[e['from']],coords[e['to']];edge=ET.SubElement(plane,'{'+DI+'}BPMNEdge',{'id':'Edge_'+str(i),'bpmnElement':'Flow_'+str(i)})
        if b['x']>a['x']:
            x1,y1=a['x']+a['w'],a['y']+a['h']/2;x2,y2=b['x'],b['y']+b['h']/2;mid=(x1+x2)/2;pts=[(x1,y1),(mid,y1),(mid,y2),(x2,y2)]
        else:
            x1,y1=a['x']+a['w']/2,a['y']+a['h'];x2,y2=b['x']+b['w']/2,b['y']+b['h'];bottom=max(a['y']+a['h'],b['y']+b['h'])+35;pts=[(x1,y1),(x1,bottom),(x2,bottom),(x2,y2)]
        pts=g.get('routes',{}).get(e['from']+'>'+e['to'],pts)
        for x,y in pts:ET.SubElement(edge,'{'+DDI+'}waypoint',{'x':str(x),'y':str(y)})
        key=e['from']+'>'+e['to']
        if key in labels['edges']:
            b=labels['edges'][key];label=ET.SubElement(edge,'{'+DI+'}BPMNLabel')
            ET.SubElement(label,'{'+DC+'}Bounds',dict(x=str(b['x']),y=str(b['y']),width=str(b['w']),height=str(b['h'])))
    ET.indent(root,space='  ')
    return ET.tostring(root,encoding='unicode',xml_declaration=True)

def import_xml(xml,mode,editor=False):
    """Import only the supported descriptive subset; refuse lossy conversions."""
    if not isinstance(xml,str) or len(xml)>250000 or re.search(r'<!\s*(?:DOCTYPE|ENTITY)',xml,re.I):raise ValueError('XML inválido, muito grande ou com declaração proibida.')
    try:root=ET.fromstring(xml)
    except ET.ParseError as e:raise ValueError('XML BPMN inválido.') from e
    q=lambda x:'{'+BPMN+'}'+x
    if root.tag!=q('definitions'):raise ValueError('Arquivo não é BPMN 2.0.')
    ps=root.findall(q('process'))
    if len(ps)!=1:raise ValueError('Importação aceita um único processo.')
    collaboration=root.find(q('collaboration'));participant=None
    if collaboration is not None:
        participants=collaboration.findall(q('participant'))
        if not editor or len(participants)!=1 or len(list(collaboration))!=1 or participants[0].get('processRef')!=ps[0].get('id'):raise ValueError('A edição integrada aceita apenas um pool, sem mensagens ou colaboração externa.')
        participant=participants[0]
    if editor and ps[0].get('isExecutable','false').lower()=='true':raise ValueError('O editor aceita somente modelos descritivos não executáveis.')
    p=ps[0];reverse={v:k for k,v in TYPES.items()};nodes=[];edges=[];mapping={};edge_mapping={}
    for child in p:
        tag=child.tag.removeprefix('{'+BPMN+'}')
        if tag in reverse:
            old=child.get('id');key=(old.removeprefix('Node_') if old and re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,47}',old.removeprefix('Node_')) else 'N'+str(len(nodes)+1))
            if key in mapping.values():key='FDN_import_'+str(len(nodes)+1)
            if not old or old in mapping:raise ValueError('Elemento sem ID ou duplicado.')
            if any(x.tag not in (q('documentation'),q('incoming'),q('outgoing')) for x in child):raise ValueError('Elemento contém semântica BPMN não suportada.')
            mapping[old]=key;note=child.findtext(q('documentation')) or '';role='';evidence=note
            if note.startswith('Papel: ') and '\nEvidência/hipótese: ' in note:role,evidence=note[6:].split('\nEvidência/hipótese: ',1)
            nodes.append({'id':key,'type':reverse[tag],'name':child.get('name') or tag,'role':role,'evidence':evidence})
        elif tag not in ('sequenceFlow','documentation') and not (editor and tag=='laneSet'):raise ValueError('Elemento BPMN não suportado: '+tag)
    for child in p.findall(q('sequenceFlow')):
        if any(x.tag not in (q('documentation'),) for x in child):raise ValueError('Expressões executáveis não suportadas na importação.')
        edges.append({'from':mapping.get(child.get('sourceRef')),'to':mapping.get(child.get('targetRef')),'label':child.get('name','')});edge_mapping[child.get('id')]=edges[-1]
    result={'title':p.get('name') or (participant.get('name') if participant is not None else None) or 'Processo importado','mode':mode,'nodes':nodes,'edges':edges}
    if editor:
        shapes={sh.get('bpmnElement'):sh for sh in root.iter('{'+DI+'}BPMNShape')}
        def read_bounds(sh):
            b=sh.find('{'+DC+'}Bounds') if sh is not None else None
            if b is None:raise ValueError('Elemento de diagrama sem posição.')
            return {a:float(b.get(k)) for a,k in [('x','x'),('y','y'),('w','width'),('h','height')]}
        lane_sets=p.findall(q('laneSet'));lanes=[]
        if len(lane_sets)>1:raise ValueError('Apenas um conjunto de raias é suportado.')
        for ls in lane_sets:
            for ln in ls:
                if ln.tag!=q('lane') or any(x.tag!=q('flowNodeRef') for x in ln):raise ValueError('Raias aninhadas não suportadas.')
                old=ln.get('id');name=ln.get('name') or 'Papel a confirmar';members=[mapping.get(x.text) for x in ln.findall(q('flowNodeRef'))]
                if None in members:raise ValueError('Referência de raia inválida.')
                lanes.append({'id':'Lane_'+str(len(lanes)+1),'name':name,'nodes':members,'bounds':read_bounds(shapes.get(old))})
                for n in nodes:
                    if n['id'] in members and n['type'] in ('task','decision'):n['role']='' if name=='Papel a confirmar' else name
        if lanes:result['lanes']=lanes
        if participant is not None and lanes:result['pool']=read_bounds(shapes.get(participant.get('id')))
        elif participant is not None and not lanes:raise ValueError('Pool sem raias não suportado pelo armazenamento atual.')
    positions={};routes={}
    for sh in root.iter('{'+DI+'}BPMNShape'):
        key=mapping.get(sh.get('bpmnElement'));b=sh.find('{'+DC+'}Bounds')
        if key and b is not None:positions[key]={a:float(b.get(k)) for a,k in [('x','x'),('y','y'),('w','width'),('h','height')]}
    for ed in root.iter('{'+DI+'}BPMNEdge'):
        e=edge_mapping.get(ed.get('bpmnElement'))
        if e and e['from'] and e['to']:
            pts=[(float(w.get('x')),float(w.get('y'))) for w in ed.findall('{'+DDI+'}waypoint')]
            if len(pts)>=2:routes[e['from']+'>'+e['to']]=pts
    if editor and positions:result['positions']=positions
    if editor and routes:result['routes']=routes
    return validate(result)

GRAPH_SCHEMA={'type':'object','properties':{'title':{'type':'string'},'mode':{'type':'string','enum':['AS IS','TO BE']},'nodes':{'type':'array','minItems':2,'maxItems':12,'items':{'type':'object','properties':{'id':{'type':'string'},'type':{'type':'string','enum':list(TYPES)},'name':{'type':'string'},'role':{'type':'string'},'evidence':{'type':'string'}},'required':['id','type','name','role','evidence']}},'edges':{'type':'array','items':{'type':'object','properties':{'from':{'type':'string'},'to':{'type':'string'},'label':{'type':'string'}},'required':['from','to','label']}}},'required':['title','mode','nodes','edges']}

def check_generated(graph,mode,source):
    g=validate(graph)
    if g['mode']!=mode:raise ValueError('Tipo do modelo diverge da solicitação.')
    for n in g['nodes']:
        if n['type'] in ('task','decision'):
            evidence=n['evidence'].strip()
            if mode=='AS IS' and (len(evidence)<8 or evidence not in source):raise ValueError('Evidência literal ausente da fonte: '+n['name'])
            if mode=='TO BE' and not evidence.startswith('PROPOSTA:'):raise ValueError('Atividade futura deve ser marcada PROPOSTA: '+n['name'])
    return g


def normalize_generated(graph):
    """Normalize unambiguous references only; never guess duplicate ID endpoints."""
    if not isinstance(graph,dict) or not isinstance(graph.get('nodes'),list) or not isinstance(graph.get('edges'),list):raise ValueError('Modelo gerado inválido.')
    aliases={'startEvent':'start','endEvent':'end','exclusiveGateway':'decision','userTask':'task','serviceTask':'task'}
    mapping={};nodes=[]
    for i,n in enumerate(graph['nodes'],1):
        if not isinstance(n,dict):raise ValueError('Elemento inválido.')
        old=n.get('id')
        if not isinstance(old,(str,int)) or isinstance(old,bool) or not str(old).strip() or str(old) in mapping:raise ValueError('Identificador ausente ou duplicado; referência ambígua.')
        key='FDN_'+str(i);mapping[str(old)]=key;nodes.append(dict(n,id=key,type=aliases.get(n.get('type'),n.get('type'))))
    if all(isinstance(n.get('id'),str) and re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,47}',n['id']) for n in graph['nodes']):
        mapping={n['id']:n['id'] for n in graph['nodes']}
        for n,original in zip(nodes,graph['nodes']):n['id']=original['id']
    edges=[]
    for e in graph['edges']:
        if not isinstance(e,dict):raise ValueError('Conexão inválida.')
        edges.append(dict(e,**{'from':mapping.get(str(e.get('from'))),'to':mapping.get(str(e.get('to')))}))
    return dict(graph,nodes=nodes,edges=edges)


# The generator supplies positions, not identifiers. Python owns the stable graph IDs.
GENERATION_SCHEMA={'type':'object','additionalProperties':False,'properties':{'title':{'type':'string'},'mode':{'type':'string','enum':['AS IS','TO BE']},'nodes':{'type':'array','minItems':2,'maxItems':8,'items':{'type':'object','additionalProperties':False,'properties':{'type':{'type':'string','enum':list(TYPES)},'name':{'type':'string'},'role':{'type':'string'},'evidence':{'type':'string'}},'required':['type','name','role','evidence']}},'edges':{'type':'array','minItems':1,'maxItems':16,'items':{'type':'object','additionalProperties':False,'properties':{'from_position':{'type':'integer','minimum':1,'maximum':8},'to_position':{'type':'integer','minimum':1,'maximum':8},'label':{'type':'string'}},'required':['from_position','to_position','label']}}},'required':['title','mode','nodes','edges']}

def materialize_generated(graph):
    if not isinstance(graph,dict) or not isinstance(graph.get('nodes'),list) or not isinstance(graph.get('edges'),list):raise ValueError('Modelo gerado inválido.')
    nodes=graph['nodes'];edges=graph['edges']
    # Accept the earlier schema only when it has explicit, unambiguous references.
    if nodes and all(isinstance(n,dict) and 'id' in n for n in nodes):return normalize_generated(graph)
    if any(not isinstance(n,dict) or 'id' in n for n in nodes):raise ValueError('Mistura de identificadores e posições.')
    result=[]
    for e in edges:
        if not isinstance(e,dict):raise ValueError('Conexão inválida.')
        a,b=e.get('from_position'),e.get('to_position')
        if type(a)!=int or type(b)!=int or not 1<=a<=len(nodes) or not 1<=b<=len(nodes):raise ValueError('Posição de conexão fora do modelo.')
        result.append({'from':'N'+str(a),'to':'N'+str(b),'label':e.get('label','')})
    return normalize_generated(dict(graph,nodes=[dict(n,id='N'+str(i)) for i,n in enumerate(nodes,1)],edges=result))

# Ordered, evidence-backed activities. Boundaries and sequence IDs belong to the engine.
ACTIVITY_SCHEMA={'type':'object','additionalProperties':False,'properties':{'title':{'type':'string'},'mode':{'type':'string','enum':['AS IS','TO BE']},'activities':{'type':'array','minItems':1,'maxItems':6,'items':{'type':'object','additionalProperties':False,'properties':{'name':{'type':'string'},'role':{'type':'string'},'evidence':{'type':'string'}},'required':['name','role','evidence']}}},'required':['title','mode','activities']}

# Conservative lexical grounding is a rejection filter, not semantic certification.
_GAP=re.compile(r'\b(?:não há|não existe|não existem|ausência de|sem responsável|não possui|não é realizad[oa]|não realiza|não realizam|não executa|não executam|deve ser|deverá|pretende|proposta de)\b',re.I)
_STOP=set('a o as os um uma uns umas de da do das dos em no na nos nas por para com e ao aos que se'.split())
def _words(text):
    text=''.join(c for c in unicodedata.normalize('NFKD',text.casefold()) if not unicodedata.combining(c))
    return [w for w in re.findall(r'[a-z0-9]+',text) if w not in _STOP]
def _matches(word, choices):
    # Inflection tolerance only; no synonym or factual inference.
    return any(word==x or (len(word)>=4 and len(x)>=4 and (word.rstrip('s')==x.rstrip('s') or (min(len(word),len(x))>=5 and word[:max(4,min(len(word),len(x))-2)]==x[:max(4,min(len(word),len(x))-2)]))) for x in choices)
def activity_grounding(name, role, evidence, source):
    if len(evidence)<8 or evidence not in source:raise ValueError('Evidência literal ausente da fonte: '+name)
    # Include the containing sentence, so a shortened quote cannot hide negation.
    contexts=[]
    for m in re.finditer(re.escape(evidence),source):
        left=max(source.rfind('.',0,m.start()),source.rfind('\n',0,m.start()))+1
        right=re.search(r'[.\n]',source[m.end():]);end=m.end()+right.start() if right else len(source)
        contexts.append(source[left:end])
    if _GAP.search(evidence) or any(_GAP.search(c) for c in contexts):raise ValueError('Lacuna ou proposta não representa atividade atual: '+name)
    words=_words(name);literal=_words(evidence)
    if not words or not _matches(words[0],literal):raise ValueError('Ação não sustentada pela evidência: '+name)
    context_words=_words(' '.join(contexts))
    missing=[w for w in words[1:] if not _matches(w,literal) and not _matches(w,context_words)]
    if missing:raise ValueError('Complemento sem apoio textual: '+name+' ('+', '.join(missing)+')')
    if role and any(not _matches(w,context_words+literal) for w in _words(role)):raise ValueError('Papel sem apoio textual: '+name)

def inspect_activities(value,mode,source):
    if not isinstance(value,dict) or value.get('mode')!=mode:raise ValueError('Tipo de processo divergente ou resposta inválida.')
    clean_text(value.get('title',''),200,True)
    a=value.get('activities')
    if not isinstance(a,list) or not 1<=len(a)<=6:raise ValueError('Informe de uma a seis atividades.')
    accepted=[];rejected=[];seen=set()
    for i,item in enumerate(a):
        try:
            if not isinstance(item,dict):raise ValueError('Atividade inválida.')
            name=clean_text(item.get('name',''),160,True);evidence=clean_text(item.get('evidence',''),1000,True);role=clean_text(item.get('role',''),160)
            key=name.casefold()
            if key in seen:raise ValueError('Atividade repetida.')
            if mode=='AS IS':activity_grounding(name,role,evidence,source)
            elif not evidence.startswith('PROPOSTA:'):raise ValueError('Atividade futura deve ser marcada PROPOSTA: '+name)
            seen.add(key);accepted.append({'position':i,'activity':item})
        except (ValueError,TypeError) as e:rejected.append({'position':i,'activity':item,'reason':str(e)})
    return accepted,rejected

REPAIR_SCHEMA={'type':'object','additionalProperties':False,'properties':{'resolutions':{'type':'array','minItems':1,'maxItems':6,'items':{'type':'object','additionalProperties':False,'properties':{'position':{'type':'integer','minimum':0,'maximum':5},'decision':{'type':'string','enum':['replace','gap','unsupported']},'reason':{'type':'string'},'name':{'type':'string'},'role':{'type':'string'},'evidence':{'type':'string'}},'required':['position','decision','reason','name','role','evidence']}}},'required':['resolutions']}

# Resolve only provable local cases; never manufacture evidence or silently drop TO BE.
def local_resolution(rejected,mode,source):
    if mode!='AS IS':return None
    item=rejected['activity'];reason=rejected['reason'];pos=rejected['position']
    if not isinstance(item,dict):return None
    if reason.startswith('Lacuna ou proposta'):
        return dict(position=pos,decision='gap',reason=reason,name='',role='',evidence='')
    if not reason.startswith('Evidência literal ausente'):return None
    quote=item.get('evidence','');words=list(re.finditer(r'\S+',quote));candidates=set()
    # Only contiguous excerpts of the original quote, allowing case differences.
    for i in range(len(words)):
        for j in range(i+2,len(words)):
            fragment=quote[words[i].start():words[j].end()]
            for m in re.finditer(re.escape(fragment),source,re.I):
                literal=m.group()
                try:activity_grounding(item['name'],item['role'],literal,source)
                except (ValueError,TypeError,KeyError):continue
                candidates.add(literal)
    maximal=[x for x in candidates if not any(x!=y and x in y for y in candidates)]
    if len(maximal)!=1:return None
    return dict(position=pos,decision='replace',reason='Trecho literal único recuperado e revalidado na fonte.',name=item['name'],role=item['role'],evidence=maximal[0])

SINGLE_REPAIR_SCHEMA={'type':'object','additionalProperties':False,'properties':{'resolutions':dict(REPAIR_SCHEMA['properties']['resolutions'],maxItems=1)},'required':['resolutions']}

def repair_activities(value,mode,source,accepted,rejected,reply):
    expected={r['position']:r for r in rejected};merged={r['position']:r['activity'] for r in accepted};audit=[]
    resolutions=reply.get('resolutions') if isinstance(reply,dict) else None
    if not isinstance(resolutions,list) or len(resolutions)!=len(expected):raise ValueError('Recuperação deve resolver todas as atividades rejeitadas.')
    for r in resolutions:
        if not isinstance(r,dict) or type(r.get('position')) is not int or r['position'] not in expected:raise ValueError('Posição de recuperação inválida ou duplicada.')
        pos=r['position'];original=expected.pop(pos);decision=r.get('decision');reason=clean_text(r.get('reason',''),1000,True)
        if decision=='replace':merged[pos]={k:r.get(k) for k in ('name','role','evidence')}
        elif decision in ('gap','unsupported'):
            if mode!='AS IS':raise ValueError('Não omita proposta inválida sem revisão humana.')
            if decision=='gap' and not ('Lacuna ou proposta' in original['reason']):raise ValueError('Classificação de lacuna não comprovada.')
            if decision=='unsupported' and 'Lacuna ou proposta' in original['reason']:raise ValueError('Preserve a classificação explícita de lacuna.')
        else:raise ValueError('Decisão de recuperação inválida.')
        audit.append(dict(original,decision=decision,justification=reason,replacement=merged.get(pos)))
    candidate=dict(value,activities=[merged[k] for k in sorted(merged)])
    return compile_activities(candidate,mode,source),audit

def compile_activities(value,mode,source):
    if not isinstance(value,dict):raise ValueError('Resposta de atividades inválida.')
    if 'activities' not in value:
        g=check_generated(materialize_generated(value),mode,source)
        if mode=='AS IS':
            for n in g['nodes']:
                if n['type'] in ('task','decision'):activity_grounding(n['name'],n['role'],n['evidence'],source)
        return g
    accepted,rejected=inspect_activities(value,mode,source)
    if rejected:raise ValueError('; '.join(r['reason'] for r in rejected))
    nodes=[{'id':'S','type':'start','name':'Início do recorte'}]
    for i,r in enumerate(accepted,1):
        item=r['activity'];nodes.append({'id':'T'+str(i),'type':'task',**{k:item[k] for k in ('name','role','evidence')}})
    nodes.append({'id':'E','type':'end','name':'Fim do recorte'})
    edges=[{'from':x['id'],'to':y['id'],'label':''} for x,y in zip(nodes,nodes[1:])]
    return check_generated({'title':value.get('title'),'mode':mode,'nodes':nodes,'edges':edges},mode,source)

# Future-state transformations are deliberately separate from AS IS extraction.
# Python owns provenance, graph identities and the PROPOSTA marker.
_TOBE_GAP=re.compile(r'\b(?:não há|não existe|não existem|ausência de|sem responsável|não possui|não é realizad[oa]|não realiza|não realizam|não executa|não executam)\b',re.I)
_TOBE_STOP=set('não nao existe existem há ha ausencia responsável responsavel formal pela pelo possui realiza realizam executa executam consolidado consolidados consolidada consolidadas'.split())

def future_opportunities(source,objective):
    gaps=list(dict.fromkeys(s.strip() for s in re.split(r'[.\n]+',source) if _TOBE_GAP.search(s)))
    if len(gaps)>6:raise ValueError('Mais de seis lacunas explícitas: selecione um recorte de melhorias.')
    if gaps:return [{'kind':'gap','text':x} for x in gaps]
    return [{'kind':'objective','text':clean_text(objective,4000,True)}]

def future_schema(targets):
    return {'type':'object','additionalProperties':False,'properties':{'action':{'type':'string','enum':['add','alter','remove','no_change']},'target':{'type':'string','enum':list(targets)},'name':{'type':'string'},'role':{'type':'string'},'reason':{'type':'string'}},'required':['action','target','name','role','reason']}

def future_key(text):return tuple(_words(text))

def future_same(a,b):
    a,b=future_key(a),future_key(b)
    return a==b or (len(a)==len(b) and all(_matches(w,[v]) for w,v in zip(a,b)))

def future_change(value,opportunity,base,previous):
    if not isinstance(value,dict) or set(value)!={'action','target','name','role','reason'}:raise ValueError('Retorne uma única proposta com todos os campos exigidos.')
    action=value['action'];target=value['target'];name=clean_text(value['name'],160);role=clean_text(value['role'],160);reason=clean_text(value['reason'],400,True)
    tasks={n['id']:n for n in base['nodes'] if n['type']=='task'}
    if not isinstance(target,str) or target not in tasks:raise ValueError('Referência de atividade inexistente.')
    if action=='no_change':raise ValueError('Nenhuma melhoria concreta proposta; revisão humana necessária.')
    if action not in ('add','alter','remove'):raise ValueError('Operação de transformação inválida.')
    if any(x['target']==target and (action!='add' or x['action']!='add') for x in previous):raise ValueError('Transformações conflitantes na mesma atividade.')
    if action=='remove':
        if opportunity['kind']!='objective' or not re.search(r'\b(?:eliminar|remover|suprimir|excluir)\b',opportunity['text'],re.I):raise ValueError('Remoção exige objetivo humano explícito de eliminação.')
        if name or role:raise ValueError('Remoção não cria atividade substituta.')
        incoming=[e for e in base['edges'] if e['to']==target];outgoing=[e for e in base['edges'] if e['from']==target]
        if len(tasks)<=1 or len(incoming)!=1 or len(outgoing)!=1 or incoming[0]['label'] or outgoing[0]['label'] or incoming[0]['from']==outgoing[0]['to']:raise ValueError('Remoção não segura neste recorte.')
    else:
        if not name or not role or len(future_key(name))<2:raise ValueError('Informe ação concreta e papel proposto.')
        if any(future_same(name,n['name']) for n in tasks.values()) or any(future_same(name,x['name']) for x in previous):raise ValueError('Proposta repete atividade existente ou melhoria anterior.')
        if opportunity['kind']=='gap':
            topic=[w for w in _words(opportunity['text']) if w not in _TOBE_STOP and len(w)>=4]
            if not topic or not any(_matches(w,_words(name)) for w in topic):raise ValueError('A ação proposta não aborda textualmente a lacuna indicada.')
    if re.search(r'\b(?:sistema (?:já )?(?:adquirido|contratado)|cliente (?:já )?aprovou|compra aprovada)\b',name+' '+reason,re.I):raise ValueError('Proposta não pode afirmar contratação ou aceite.')
    return {'action':action,'target':target,'name':name,'role':role,'reason':reason,'opportunity':opportunity}

def build_future(base,changes):
    g=validate(base)
    if g['mode']!='AS IS' or not changes:raise ValueError('TO BE exige base AS IS e melhoria concreta.')
    # Recheck supplied operations before applying; never mutate base.
    checked=[]
    for ch in changes:checked.append(future_change({k:ch[k] for k in ('action','target','name','role','reason')},ch['opportunity'],g,checked))
    g['mode']='TO BE';g['title']=('Proposta TO BE - '+g['title'])[:200]
    nodes=g['nodes'];edges=g['edges'];used={n['id'] for n in nodes};tails={};audit=[]
    for n in nodes:
        if n['type'] in ('task','decision'):
            n['evidence']=('PROPOSTA: Manter elemento AS IS '+n['id']+'. Evidência original: '+(n['evidence'] or 'não registrada na base; validar com responsável.'))[:1000]
    for i,ch in enumerate(checked,1):
        target=ch['target'];action=ch['action'];n=next(x for x in nodes if x['id']==target)
        ev=('PROPOSTA: '+action+'; base '+target+'; insumo: '+ch['opportunity']['text'][:350]+'; justificativa: '+ch['reason'])[:1000]
        if action=='alter':n.update(name=ch['name'],role=ch['role'],evidence=ev);newid=target
        elif action=='remove':
            inc=next(e for e in edges if e['to']==target);out=next(e for e in edges if e['from']==target)
            edges.remove(inc);edges.remove(out);edges.append({'from':inc['from'],'to':out['to'],'label':''});nodes.remove(n);newid=None
        else:
            newid='Future_'+str(i)
            while newid in used:newid+='X'
            used.add(newid);anchor=tails.get(target,target);out=next(e for e in edges if e['from']==anchor);dest=out['to'];out['to']=newid
            nodes.insert(nodes.index(next(x for x in nodes if x['id']==anchor))+1,{'id':newid,'type':'task','name':ch['name'],'role':ch['role'],'evidence':ev});edges.append({'from':newid,'to':dest,'label':''});tails[target]=newid
        audit.append(dict(ch,result_id=newid))
    g=check_generated(g,'TO BE','')
    if {(future_key(n['name']),future_key(n['role'])) for n in g['nodes'] if n['type']=='task'}=={(future_key(n['name']),future_key(n['role'])) for n in base['nodes'] if n['type']=='task'}:raise ValueError('TO BE sem mudança concreta nas atividades.')
    if not any(n['type']=='task' for n in g['nodes']):raise ValueError('TO BE sem atividades.')
    return g,audit

# Complete graph schema for approved textual mapping (no silent linear fallback).
import copy as _copy
FULL_GRAPH_SCHEMA=_copy.deepcopy(GRAPH_SCHEMA)
FULL_GRAPH_SCHEMA['additionalProperties']=False
FULL_GRAPH_SCHEMA['properties']['nodes']['maxItems']=40
FULL_GRAPH_SCHEMA['properties']['nodes']['items']['additionalProperties']=False
FULL_GRAPH_SCHEMA['properties']['edges']['maxItems']=80
FULL_GRAPH_SCHEMA['properties']['edges']['items']['additionalProperties']=False
