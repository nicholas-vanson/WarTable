"""Paint the decorative extensions to the printed-1940 board. See the PWA README for source data."""
import json
import sys
from pathlib import Path

import contourpy
import numpy as np
from osgeo import gdal, ogr
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates

gdal.UseExceptions()
ogr.UseExceptions()
assets = Path(__file__).resolve().parents[1] / 'assets'
data = Path(sys.argv[1])
projection = json.loads((assets / 'world-sectors.json').read_text())['projection']
width, board_height = projection['width'], projection['height']
density = .5  # Same print resolution as the global overview.
xs = (np.arange(round(width*density))+.5)/density

# Longitude is unwrapped eastward. These shore crossings register the Canadian mainland,
# Greenland, the Kara coast, Chukotka and Alaska with the cut faces of the printed board.
north_edge = [
    (0,-116,66),(430,-102,65.8),(909,-86.09,66),(934,-53.54,67.5),(1170,-43,67.5),
    (1422,-33.28,67.5),(1550,-30,67),(1950,-24,67.6),(2200,-20,70),(3250,-5,72.3),(4450,18,73.4),
    (5540,37,72.8),(6400,52,70.8),(6809,60.93,69),(7400,64.5,67.5),
    (7800,71,65.8),(8150,77,66.6),(9120,93,69),(10050,111,69.2),(11350,133,67.9),
    (12600,152,66.6),(13430,172,65.4),(13997,189.82,66),(14372,193.17,66),
    (14950,207,65.5),(15540,228,65.7),(16000,244,66)]
south_edge = [(width*i/(projection['columns']-1), lon, lat)
              for i,(lon,lat) in enumerate(projection['grid'][-projection['columns']:])]

# A lightly smoothed longitude scale opens the chart away from compressed printed coasts.
def registration(edge):
    x, lon, lat = np.array(edge).T
    regular = np.linspace(0,width,1601)
    offset = np.interp(regular,x,lon)-regular*360/width
    smooth = gaussian_filter(offset[:-1],45,mode='wrap')
    outer = regular*360/width+np.r_[smooth,smooth[0]]
    knots = np.union1d(x,regular[::20])
    return np.c_[knots,np.interp(knots,x,lon),np.interp(knots,x,lat),np.interp(knots,regular,outer)].round(4)

def raster_mask(name, pole):
    low, high = (55,90) if pole==90 else (-90,-30)
    return gdal.Rasterize('',str(data/(name+'.geojson')),format='MEM',outputType=gdal.GDT_Byte,
                          outputBounds=[-180,low,180,high],width=360*60,height=(high-low)*60,
                          burnValues=[255]).ReadAsArray(), high

def sample(grid, gx, gy):
    # Duplicate one source meridian on each side for interpolation across the dateline.
    return map_coordinates(np.pad(grid,((0,0),(1,1)),mode='wrap'),[gy,gx+1],
                           order=1,mode='nearest',prefilter=False)

def physical_maps(edge,pole,rows):
    x,lon,lat,outer = edge.T
    inner_lon,inner_lat,outer_lon = (np.interp(xs,x,a) for a in (lon,lat,outer))
    t = (np.arange(rows)+.5)/rows
    if pole==90:t=t[::-1]
    t=t[:,None]
    lons = (inner_lon+(outer_lon-inner_lon)*t+180)%360
    lats = inner_lat+(pole-inner_lat)*t
    def mask(name):
        grid,top = raster_mask(name,pole)
        return sample(grid,lons*60-.5,(top-lats)*60-.5)>127
    land=mask('ne_50m_land')
    glacier=mask('ne_10m_glaciated_areas')
    shelf=mask('ne_50m_antarctic_ice_shelves_polys') if pole<0 else np.zeros_like(land)
    grd=gdal.Open(str(data/'earth_relief_06m_p.grd'))
    band=grd.GetRasterBand(1)
    elevation=sample(band.ReadAsArray().astype('f')*band.GetScale(),lons*10-.5,(90-lats)*10-.5)
    return land|shelf,glacier,shelf,elevation,lats

def signed_coast(mask):
    # Wrap the distance calculation far enough for the widest shelf wash.
    padded=np.pad(mask,((0,0),(64,64)),mode='wrap')
    return (distance_transform_edt(padded)-distance_transform_edt(~padded))[:,64:-64].astype('f')

def linework(field):
    padded=np.pad(field,((0,0),(1,1)),mode='wrap')
    paths=contourpy.contour_generator(x=np.r_[-1,xs,width+1],
        y=(np.arange(field.shape[0])+.5)/density,z=padded).lines(0)
    ink=[]
    for coords in paths:
        if len(coords)<3:continue
        line=ogr.Geometry(ogr.wkbLineString)
        for x,y in coords:line.AddPoint_2D(max(0,min(width,x)),y)
        pts=line.Simplify(1.15).GetPoints()
        if len(pts)>2:ink.append('M'+' '.join(f'{x:.1f},{y:.1f}' for x,y,*_ in pts))
    return ''.join(ink)

def label_points(edge,pole,height,entries):
    x,lon,lat,outer=edge.T
    inner_lon,inner_lat,outer_lon=(np.interp(xs,x,a) for a in (lon,lat,outer))
    labels=[]
    for name,meridian,parallel,size in entries:
        t=(parallel-inner_lat)/(pole-inner_lat)
        projected=inner_lon+(outer_lon-inner_lon)*t
        meridian=(meridian-projected[0])%360+projected[0]
        cx=np.interp(meridian,projected,xs)
        fraction=np.interp(cx,xs,t)
        y=(1-fraction if pole==90 else fraction)*height
        labels.append([name,round(cx,1),round(y,1),size])
    return labels

survey=Image.open(assets/'world-staff.webp').convert('RGB')
swatch=Image.open(Path(__file__).parent/'art/staff-swatches.webp').convert('L')
sw,sh=swatch.size
texture=np.asarray(swatch.crop((sw//2+8,sh//2+8,sw-8,sh-8)).resize((400,384)),dtype='f')
texture-=np.mean(texture)
texture=np.concatenate([texture,texture[:,::-1]],axis=1)
texture=np.concatenate([texture,texture[::-1]],axis=0)
upland=np.asarray(swatch.crop((8,sh//2+8,sw//2-8,sh-8)).resize((400,384)),dtype='f')
upland-=np.mean(upland)
upland=np.concatenate([upland,upland[:,::-1]],axis=1)
upland=np.concatenate([upland,upland[::-1]],axis=0)
rng=np.random.default_rng(1940)

def pack_ice(latitude, iy, ix, noise):
    # Space leads between neighboring plates. Sampling the neighbors periodically
    # keeps a floe continuous across the west/east cut of the chart.
    pitch=25
    px=ix/pitch+.11*np.sin(iy/13)+.06*np.cos(iy/23)
    py=iy/pitch+.13*np.sin(ix*2*np.pi/100)+.06*np.cos(ix*2*np.pi/160)
    col,row=np.floor(px).astype(int),np.floor(py).astype(int)
    jitter=rng.uniform(.16,.84,(int(row.max()-row.min())+4,len(xs)//pitch,2))
    first=np.full(latitude.shape,np.inf,dtype='f')
    second=first.copy()
    for dy in (-1,0,1):
        for dx in (-1,0,1):
            site=jitter[(row+dy)%jitter.shape[0],(col+dx)%jitter.shape[1]]
            distance=(col+dx+site[:,:,0]-px)**2+(row+dy+site[:,:,1]-py)**2
            second=np.minimum(second,np.maximum(first,distance))
            first=np.minimum(first,distance)
    concentration=np.clip((latitude-78.5)/8+noise*.20,0,1)
    plate=np.clip((np.sqrt(second)-np.sqrt(first))*pitch/(.65+3*(1-concentration)),0,1)
    return concentration*(.22+.65*plate)

def paint(name,raw_edge,pole,height,labels):
    rows=round(height*density)
    edge=registration(raw_edge)
    land,ice,shelf,elev,lat=physical_maps(edge,pole,rows)
    coast=signed_coast(land)
    # Pin the first scanline to the reference plate. Off the cut the survey shoreline takes over.
    inside=np.zeros_like(xs,dtype=bool)
    if pole==90:
        for left,right in [(0,909),(934,1422),(6809,13997),(14372,width)]:
            inside |= (xs>=left)&(xs<right)
    edge_distance=signed_coast(inside[None,:])[0] if pole==90 else np.full_like(xs,-40)
    distance=np.arange(rows) if pole<0 else np.arange(rows)[::-1]
    blend=np.clip(distance[:,None]/30,0,1)
    coast=coast*blend+np.clip(edge_distance,-24,24)*(1-blend)
    land=coast>0
    surf=np.clip(.5+coast,0,1)
    gradients=gaussian_filter(elev,1.15,mode=('nearest','wrap'))
    dx=(np.roll(gradients,-1,1)-np.roll(gradients,1,1))*.5
    dy=np.gradient(gradients,axis=0)
    relief=np.tanh((-dx*.72-dy*.85)/48)
    bath=np.clip(-elev/4700,0,1)
    shore=np.exp(-np.maximum(0,-coast)/5)
    bank=np.exp(-np.maximum(0,-coast)/22)
    snow=np.maximum(gaussian_filter(ice.astype('f'),.8),np.clip((elev-650)/1450,0,.87))
    if pole<0:snow=np.maximum(snow,.94)
    swash=np.exp(-abs(coast)/1.6)
    iy,ix=np.indices(land.shape,sparse=True)
    grain=texture[iy%texture.shape[0],ix%texture.shape[1]]*.30
    grain+=rng.normal(0,.9,land.shape).astype('f')
    bx=(ix+19*np.sin(iy/36)).astype(int)
    by=(iy+31*np.cos(ix*2*np.pi/500)).astype(int)
    brush=upland[by%upland.shape[0],bx%upland.shape[1]]*.32
    brush+=upland[(2*iy)%upland.shape[0],(2*ix)%upland.shape[1]]*.14
    # Broken pack is illustrative, feathered into open water without a dated ice-limit line.
    pack=0
    if pole==90:
        floes=rng.standard_normal((rows,len(xs)),dtype='f')
        for scale,amount in [(16,.55),(4,.35),(1,.10)]:
            floe=gaussian_filter(floes,scale,mode=('nearest','wrap'))
            pack+=amount*floe/floe.std()
        pack=pack_ice(lat,iy,ix,pack)
    # Fine relief contours strengthen the polar plateau and underwater ridges.
    spacing=np.where(land,400,1000)
    dist=np.abs((elev+spacing/2)%spacing-spacing/2)
    contour=np.clip(1-dist/(np.minimum(28,np.hypot(dx,dy))+.1),0,1)
    # Glaciated uplands have a cool paper wash. Floating shelves have a lower, flatter value.
    # Bathymetry carries the shelf tint and ridge light from the same measured relief grid.
    rgb=np.empty((*land.shape,3),dtype=np.uint8)
    for c,(shoal,deep,plain,snowy,floating,edge_tint) in enumerate(zip(
            (124,153,164),(82,117,145),(203,201,165),(223,227,215),(200,216,216),(221,216,187))):
        water=shoal+(deep-shoal)*bath+relief*6+shore*8+bank*5
        ground=plain+(snowy-plain)*snow
        water+=pack*((192,209,207)[c]-water)
        ground=np.where(shelf,floating,ground)+relief*np.where(shelf,5,23)+brush
        tone=water+(ground-water)*surf+grain-contour*np.where(land,7,4)
        tone+=swash*(edge_tint-tone)*.48
        # Match surveyed colors at the join, using a shallow band of the original material.
        edge_rows=np.minimum(distance,8)
        ref=np.asarray(survey)[edge_rows if pole==90 else survey.height-1-edge_rows,:,c]
        seam=rows-1 if pole==90 else 0
        for surface,same in [(inside,land),(~inside,~land)]:
            weight=gaussian_filter(surface.astype('f'),10,mode='wrap')
            bias=gaussian_filter((ref[seam]-tone[seam])*surface,10,mode='wrap')/np.maximum(.001,weight)
            tone+=np.clip(bias,-40,40)*np.exp(-distance[:,None]/66)*same*surface
        weight=np.exp(-distance[:,None]/9)
        rgb[:,:,c]=np.clip(tone*(1-weight)+ref*weight,0,255)
    Image.fromarray(rgb).save(assets/('polar-'+name+'.webp'),quality=78,method=6)
    return dict(height=height,registration=edge.tolist(),shore=linework(coast),
                labels=label_points(edge,pole,height,labels))

chart={'north':paint('north',north_edge,90,1440,[
    ('ARCTIC OCEAN',125,85.7,82),('Canadian Arctic Archipelago',-99,76,32),
    ('Greenland',-42,76.4,36),('Svalbard',17,78.8,27),('Barents Sea',41,74.6,35),
    ('Beaufort Sea',-141,74,34)]),
       'south':paint('south',south_edge,-90,2400,[
    ('SOUTHERN OCEAN',90,-59,70),('ANTARCTICA',56,-82,94),('Weddell Sea',-42,-68,40),
    ('Ross Sea',-175,-72,40),('Ross Ice Shelf',-176,-80.6,30),('Amundsen Sea',-112,-69,34)])}
(assets/'polar-chart.json').write_text(json.dumps(chart,separators=(',',':'))+'\n')
