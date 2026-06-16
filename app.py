"Plot a PNG using matplotlib in a web request, using Flask."

# Install dependencies, preferably in a virtualenv:
#
# pip install flask matplotlib
#
# Run the development server:
#
# python app.py
#
# Go to http://localhost:5000/plot.png and see a plot of random data.

import os
import secrets
from io import BytesIO
import numpy
import lentoODE
import inrunODE
import land
import inter

from flask import Flask, make_response, render_template_string, url_for, request, session
from wtforms import Form, FloatField
from wtforms.validators import NumberRange
import matplotlib
matplotlib.use("agg")
import matplotlib.colors
import matplotlib.cm
import matplotlib.lines
from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas
from matplotlib.figure import Figure
from matplotlib.collections import LineCollection

############################################################
## Data of the computation via WTForm ##
############################################################

class Data(Form):
    friction   = FloatField('Friction coeff (0.02–0.06)',  default=0.05,
                            validators=[NumberRange(min=0.0,  max=0.5,   message='friction must be 0–0.5')])
    airdrag    = FloatField('Air drag const',              default=0.4,
                            validators=[NumberRange(min=0.0,  max=5.0,   message='airdrag must be 0–5')])
    radius     = FloatField('Inrun radius 1 (m)',          default=25,
                            validators=[NumberRange(min=1.0,  max=200.0, message='radius must be 1–200 m')])
    radius2    = FloatField('Inrun radius 2 (m)',          default=20,
                            validators=[NumberRange(min=1.0,  max=200.0, message='radius2 must be 1–200 m')])
    angle      = FloatField('Inrun angle (°)',             default=24,
                            validators=[NumberRange(min=0.0,  max=89.0,  message='angle must be 0–89°')])
    takeangle  = FloatField('Takeoff angle (°)',           default=20,
                            validators=[NumberRange(min=0.0,  max=89.0,  message='takeangle must be 0–89°')])
    flat       = FloatField('Flat section length (m)',     default=5,
                            validators=[NumberRange(min=0.0,  max=100.0, message='flat must be 0–100 m')])
    height     = FloatField('Inrun height (m)',            default=24,
                            validators=[NumberRange(min=0.0,  max=200.0, message='height must be 0–200 m')])
    takeheight = FloatField('Takeoff height (m)',          default=4,
                            validators=[NumberRange(min=0.0,  max=50.0,  message='takeheight must be 0–50 m')])
    landlength = FloatField('Landing table length (m)',    default=10,
                            validators=[NumberRange(min=0.0,  max=100.0, message='landlength must be 0–100 m')])
    landangle  = FloatField('Landing angle (°)',           default=24,
                            validators=[NumberRange(min=0.1,  max=89.0,  message='landangle must be 0.1–89°')])
    landheight = FloatField('Landing height (m)',          default=20,
                            validators=[NumberRange(min=0.0,  max=200.0, message='landheight must be 0–200 m')])
    landdrop   = FloatField('Drop from takeoff (m)',       default=1,
                            validators=[NumberRange(min=0.0,  max=50.0,  message='landdrop must be 0–50 m')])

###########################################################
## Templates for the html as filled and so ##
###########################################################

template_form = """<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Kicker Computatio</title>
  <link rel=stylesheet type=text/css href="{{ url_for('static', filename='style.css') }}">
</head>
<body>
<div class=page>
  <h1>Kicker Computatio</h1>
  <p>Physics simulation for ski/snowboard kickers. The green band shows ±10% uncertainty in friction and air drag.
  Air resistance is quadratic in speed; default coefficient matches
  <a href="http://biomekanikk.nih.no/xchandbook/ski4.html">wind-tunnel tests for cross-country skiers</a>.
  More info at <a href="http://users.jyu.fi/~tujuojal/harrasteosio.html">my website</a>.</p>
  <div class=img>
    <img src="{{ url_for('plot') }}" width="100%" alt="Default simulation plot">
  </div>

  <h2>Set the parameters</h2>
  <form method="POST" action="/">
    <input type="hidden" name="_csrf_token" value="{{ csrf_token }}">

    <fieldset>
      <legend>Inrun</legend>
      <div class=field>{{ form.friction.label }} {{ form.friction() }}
        {% for e in form.friction.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.airdrag.label }} {{ form.airdrag() }}
        {% for e in form.airdrag.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.radius.label }} {{ form.radius() }}
        {% for e in form.radius.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.radius2.label }} {{ form.radius2() }}
        {% for e in form.radius2.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.angle.label }} {{ form.angle() }}
        {% for e in form.angle.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.flat.label }} {{ form.flat() }}
        {% for e in form.flat.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.height.label }} {{ form.height() }}
        {% for e in form.height.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
    </fieldset>

    <fieldset>
      <legend>Takeoff</legend>
      <div class=field>{{ form.takeangle.label }} {{ form.takeangle() }}
        {% for e in form.takeangle.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.takeheight.label }} {{ form.takeheight() }}
        {% for e in form.takeheight.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
    </fieldset>

    <fieldset>
      <legend>Landing</legend>
      <div class=field>{{ form.landlength.label }} {{ form.landlength() }}
        {% for e in form.landlength.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.landangle.label }} {{ form.landangle() }}
        {% for e in form.landangle.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.landheight.label }} {{ form.landheight() }}
        {% for e in form.landheight.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.landdrop.label }} {{ form.landdrop() }}
        {% for e in form.landdrop.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
    </fieldset>

    <button type="submit" class="btn">Compute</button>
  </form>
</div>
</body>
</html>
"""

#########################################################
## and the other template... ##
#########################################################

completed_template = """<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Kicker Computatio — Results</title>
  <link rel=stylesheet type=text/css href="{{ url_for('static', filename='style.css') }}">
</head>
<body>
<div class=page>
  <h1>Kicker Computatio</h1>
  <div class=img>
    <img src="{{ url_for('replot') }}" width="100%" alt="Simulation result plot">
  </div>

  <h2>Adjust parameters</h2>
  <form method="POST" action="/">
    <input type="hidden" name="_csrf_token" value="{{ csrf_token }}">

    <fieldset>
      <legend>Inrun</legend>
      <div class=field>{{ form.friction.label }} {{ form.friction() }}
        {% for e in form.friction.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.airdrag.label }} {{ form.airdrag() }}
        {% for e in form.airdrag.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.radius.label }} {{ form.radius() }}
        {% for e in form.radius.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.radius2.label }} {{ form.radius2() }}
        {% for e in form.radius2.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.angle.label }} {{ form.angle() }}
        {% for e in form.angle.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.flat.label }} {{ form.flat() }}
        {% for e in form.flat.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.height.label }} {{ form.height() }}
        {% for e in form.height.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
    </fieldset>

    <fieldset>
      <legend>Takeoff</legend>
      <div class=field>{{ form.takeangle.label }} {{ form.takeangle() }}
        {% for e in form.takeangle.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.takeheight.label }} {{ form.takeheight() }}
        {% for e in form.takeheight.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
    </fieldset>

    <fieldset>
      <legend>Landing</legend>
      <div class=field>{{ form.landlength.label }} {{ form.landlength() }}
        {% for e in form.landlength.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.landangle.label }} {{ form.landangle() }}
        {% for e in form.landangle.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.landheight.label }} {{ form.landheight() }}
        {% for e in form.landheight.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
      <div class=field>{{ form.landdrop.label }} {{ form.landdrop() }}
        {% for e in form.landdrop.errors %}<span class=error> {{ e }}</span>{% endfor %}</div>
    </fieldset>

    <button type="submit" class="btn">Recompute</button>
  </form>
</div>
</body>
</html>
"""


###########################################################################
## now the application itself ############
###########################################

app = Flask(__name__)
app.secret_key = os.environ.get('SECRET_KEY', 'jumpcomput-change-this-secret-in-production')

# Scaling factors for uncertainty band (±10% on friction and airdrag)
lista = [0.9, 1.1]

def _efh_sweep(lent, alast, n=25, krange=(0.65, 1.35)):
    """
    Compute EFH across a wide range of the landing zone by running N flight
    simulations with takeoff speed scaled from krange[0] to krange[1] times
    the nominal speed.  Each trajectory lands at a different point on the
    slope, giving full EFH coverage rather than a single flight path.

    Returns (x_sorted, efh_sorted) — one (x, EFH) pair per trajectory that
    successfully intersects the landing zone.
    """
    g = 9.81
    v0    = float(numpy.sqrt(lent.vxalku**2 + lent.vyalku**2))
    theta = float(numpy.arctan2(lent.vyalku, lent.vxalku))

    xs, efhs = [], []
    for k in numpy.linspace(krange[0], krange[1], n):
        vx0 = k * v0 * numpy.cos(theta)
        vy0 = k * v0 * numpy.sin(theta)
        # Use finer steps and longer time for better intersection accuracy
        lk = lentoODE.Lento(float(lent.sxalku), float(lent.syalku),
                             float(vx0), float(vy0), steps=60, time=7.0)
        lk.D = lent.D
        lk.A = lent.A

        idx = inter.osuma(lk, alast)
        if idx >= len(lk.sx) - 1:
            continue

        x  = float(lk.sx[idx])
        vx = float(lk.vx[idx])
        vy = float(lk.vy[idx])

        dx_s = 1e-3
        dy   = alast.alasgeom(x + dx_s) - alast.alasgeom(x)
        alpha = float(numpy.arctan2(-dy, dx_s))

        v_n = vx * numpy.sin(alpha) + vy * numpy.cos(alpha)
        xs.append(x)
        efhs.append(v_n**2 / (2.0 * g))

    if not xs:
        return numpy.array([]), numpy.array([])

    order = numpy.argsort(xs)
    return numpy.array(xs)[order], numpy.array(efhs)[order]


def _plot_landing_efh(axis, fig, lent, alast):
    """
    Draw the landing zone as a smooth green-to-red gradient showing impact EFH.
    Green = safe landing, yellow = moderate, red = hard impact.
    Sections outside the sweep range are drawn in light grey.
    Returns a proxy Line2D for the legend.
    """
    xs_sweep, efhs_sweep = _efh_sweep(lent, alast)

    # Interpolate sweep results onto the landing zone sample grid
    efh_at_xx = numpy.full(len(alast.xx), numpy.nan)
    if xs_sweep.size >= 2:
        for j, x in enumerate(alast.xx):
            if xs_sweep[0] <= x <= xs_sweep[-1]:
                efh_at_xx[j] = float(numpy.interp(x, xs_sweep, efhs_sweep))

    # Each segment gets the midpoint EFH value
    efh_mid = 0.5 * (efh_at_xx[:-1] + efh_at_xx[1:])

    xy       = numpy.column_stack([alast.xx, alast.yy])
    segments = numpy.stack([xy[:-1], xy[1:]], axis=1)

    valid  = ~numpy.isnan(efh_mid)
    finite = efh_at_xx[~numpy.isnan(efh_at_xx)]
    vmax   = max(float(finite.max()) if finite.size else 1.0, 0.5)

    norm = matplotlib.colors.Normalize(vmin=0, vmax=vmax)
    cmap = matplotlib.cm.RdYlGn_r

    if numpy.any(~valid):
        axis.add_collection(
            LineCollection(segments[~valid], colors='lightgrey', linewidth=2))

    if numpy.any(valid):
        lc = LineCollection(segments[valid], cmap=cmap, norm=norm, linewidth=3)
        lc.set_array(efh_mid[valid])
        axis.add_collection(lc)
        cbar = fig.colorbar(lc, ax=axis, fraction=0.03, pad=0.02)
        cbar.set_label('Impact EFH (m)', fontsize=9)

    return matplotlib.lines.Line2D([0], [0], color=cmap(0.25),
                                   linewidth=3, label='Landing EFH')


def _clamp(value, lo, hi, default):
    """Return value clamped to [lo, hi], or default if value is not a number."""
    try:
        return max(lo, min(hi, float(value)))
    except (TypeError, ValueError):
        return default

@app.route("/", methods=['GET','POST'])
def simple():
    form = Data(request.form)
    if request.method == 'POST':
        # CSRF check
        submitted = request.form.get('_csrf_token', '')
        expected  = session.get('_csrf_token', '')
        if not submitted or not secrets.compare_digest(submitted, expected):
            return 'CSRF validation failed', 403
        if not form.validate():
            csrf_token = session.get('_csrf_token', '')
            return render_template_string(template_form, form=form, csrf_token=csrf_token)
        # Rotate token after each successful POST
        session['_csrf_token'] = secrets.token_hex(32)
        # Store submitted form values in session so /replot.png can read them
        session['form_data'] = {
            'friction':   form.friction.data,
            'airdrag':    form.airdrag.data,
            'radius':     form.radius.data,
            'radius2':    form.radius2.data,
            'angle':      form.angle.data,
            'takeangle':  form.takeangle.data,
            'flat':       form.flat.data,
            'height':     form.height.data,
            'takeheight': form.takeheight.data,
            'landlength': form.landlength.data,
            'landangle':  form.landangle.data,
            'landheight': form.landheight.data,
            'landdrop':   form.landdrop.data,
        }
        csrf_token = session['_csrf_token']
        return render_template_string(completed_template, form=form, csrf_token=csrf_token)
    else:
        session['_csrf_token'] = secrets.token_hex(32)
        csrf_token = session['_csrf_token']
        return render_template_string(template_form, form=form, csrf_token=csrf_token)

##################################################
## This is the default computation ##
##################################################

@app.route('/plot.png')
def plot():
    fig = Figure(figsize=(10, 6))
    axis = fig.add_subplot(1, 1, 1)

    ir = inrunODE.Inrun()
    ir.C = 0.05
    ir.D = 0.4
    ir.A = ir.D / ir.m
    ir.ylengthstr = 24.
    ir.runangle = 24. * 2. * numpy.pi / 360.
    ir.radius = 25.
    ir.radius2 = 20.
    ir.flat = 4.
    ir.takeoffAngle = 20. * 2. * numpy.pi / 360.
    ir.takeoffHeight = 4.
    ir.ratkaise()
    kode = ir.takeoff2()

    sxloppu = ir.sx[kode]
    syloppu = ir.sy[kode]
    vxloppu = ir.vx[kode]
    vyloppu = ir.vy[kode]

    lent = lentoODE.Lento(sxloppu, syloppu, vxloppu, vyloppu)
    lent.D = 0.4
    lent.A = lent.D / lent.m
    alast = land.Land(takeheight=1, length=10, landangle=24, landheight=20,
                      takesx=sxloppu, takesy=syloppu)
    osuma_idx = inter.osuma(lent, alast)

    xs = lent.sx
    ys = lent.sy

    for idx, i in enumerate(lista):
        ir2 = inrunODE.Inrun()
        ir2.ylengthstr = 24.
        ir2.runangle = 24. * 2. * numpy.pi / 360.
        ir2.radius = 25.
        ir2.radius2 = 20.
        ir2.flat = 4.
        ir2.takeoffAngle = 20. * 2. * numpy.pi / 360.
        ir2.takeoffHeight = 4.
        ir2.C = 0.05 * i
        ir2.D = 0.4 * i
        ir2.A = ir2.D / ir2.m
        ir2.ratkaise()
        kode2 = ir2.takeoff2()

        lent2 = lentoODE.Lento(ir2.sx[kode2], ir2.sy[kode2],
                                ir2.vx[kode2], ir2.vy[kode2])
        lent2.D = 0.4 * i
        lent2.A = lent2.D / lent2.m
        alast2 = land.Land(takeheight=1, length=10, landangle=24, landheight=20,
                           takesx=ir2.sx[kode2], takesy=ir2.sy[kode2])
        osuma2_idx = inter.osuma(lent2, alast2)

        xs2 = lent2.sx
        ys2 = lent2.sy
        lbl = "±10% uncertainty" if idx == 0 else "_nolegend_"
        axis.plot(xs2[:osuma2_idx+1], ys2[:osuma2_idx+1], color="green", linewidth=1, label=lbl)

    efh_proxy = _plot_landing_efh(axis, fig, lent, alast)
    axis.plot(xs[:osuma_idx+1], ys[:osuma_idx+1], color="red", linewidth=2, label="Flight path")
    axis.plot(ir.sx[:kode+1], ir.sy[:kode+1], color="black", linewidth=2, label="Kicker")
    axis.set_xlabel("Horizontal distance (m)")
    axis.set_ylabel("Height (m)")
    axis.set_title("Kicker flight path simulation")
    axis.grid(True, alpha=0.3)
    axis.legend(handles=[efh_proxy] + axis.get_legend_handles_labels()[0],
                loc='upper right')
    canvas = FigureCanvas(fig)
    output = BytesIO()
    canvas.print_png(output)
    response = make_response(output.getvalue())
    response.mimetype = 'image/png'
    return response

####################################################
## This will be the recomputation with parameters ##
####################################################

@app.route('/replot.png')
def replot():
    # Read form data saved to session by the POST to /.
    # _clamp guards against tampered session values.
    fd = session.get('form_data', {})
    friction   = _clamp(fd.get('friction'),   0.0,  0.5,   0.05)
    airdrag    = _clamp(fd.get('airdrag'),    0.0,  5.0,   0.4)
    radius     = _clamp(fd.get('radius'),     1.0,  200.0, 25.)
    radius2    = _clamp(fd.get('radius2'),    1.0,  200.0, 20.)
    angle      = _clamp(fd.get('angle'),      0.0,  89.0,  24.)
    takeangle  = _clamp(fd.get('takeangle'),  0.0,  89.0,  20.)
    flat       = _clamp(fd.get('flat'),       0.0,  100.0, 5.)
    height     = _clamp(fd.get('height'),     0.0,  200.0, 24.)
    takeheight = _clamp(fd.get('takeheight'), 0.0,  50.0,  4.)
    landlength = _clamp(fd.get('landlength'), 0.0,  100.0, 10.)
    landangle  = _clamp(fd.get('landangle'),  0.1,  89.0,  24.)
    landheight = _clamp(fd.get('landheight'), 0.0,  200.0, 20.)
    landdrop   = _clamp(fd.get('landdrop'),   0.0,  50.0,  1.)

    fig = Figure(figsize=(10, 6))
    axis = fig.add_subplot(1, 1, 1)

    ir = inrunODE.Inrun()
    ir.C = friction
    ir.D = airdrag
    ir.A = ir.D / ir.m
    ir.ylengthstr = height
    ir.runangle = angle * 2. * numpy.pi / 360.
    ir.radius = radius
    ir.radius2 = radius2
    ir.flat = flat
    ir.takeoffAngle = takeangle * 2. * numpy.pi / 360.
    ir.takeoffHeight = takeheight
    ir.ratkaise()
    kode = ir.takeoff2()

    sxloppu = ir.sx[kode]
    syloppu = ir.sy[kode]
    vxloppu = ir.vx[kode]
    vyloppu = ir.vy[kode]

    lent = lentoODE.Lento(sxloppu, syloppu, vxloppu, vyloppu)
    lent.D = airdrag
    lent.A = lent.D / lent.m
    alast = land.Land(takeheight=landdrop, length=landlength, landangle=landangle,
                      landheight=landheight, takesx=sxloppu, takesy=syloppu)
    osuma_idx = inter.osuma(lent, alast)

    xs = lent.sx
    ys = lent.sy

    efh_proxy = _plot_landing_efh(axis, fig, lent, alast)
    axis.plot(xs[:osuma_idx+1], ys[:osuma_idx+1], color="red", linewidth=2, label="Flight path")
    axis.plot(ir.sx[:kode+1], ir.sy[:kode+1], color="black", linewidth=2, label="Kicker")

    for idx, i in enumerate(lista):
        ir2 = inrunODE.Inrun()
        ir2.ylengthstr = height
        ir2.runangle = angle * 2. * numpy.pi / 360.
        ir2.radius = radius
        ir2.radius2 = radius2
        ir2.flat = flat
        ir2.takeoffAngle = takeangle * 2. * numpy.pi / 360.
        ir2.takeoffHeight = takeheight
        ir2.C = friction * i
        ir2.D = airdrag * i
        ir2.A = ir2.D / ir2.m
        ir2.ratkaise()
        kode2 = ir2.takeoff2()

        lent2 = lentoODE.Lento(ir2.sx[kode2], ir2.sy[kode2],
                                ir2.vx[kode2], ir2.vy[kode2])
        lent2.D = airdrag * i
        lent2.A = lent2.D / lent2.m
        alast2 = land.Land(takeheight=landdrop, length=landlength, landangle=landangle,
                           landheight=landheight, takesx=ir2.sx[kode2], takesy=ir2.sy[kode2])
        osuma2_idx = inter.osuma(lent2, alast2)

        xs2 = lent2.sx
        ys2 = lent2.sy
        lbl = "±10% uncertainty" if idx == 0 else "_nolegend_"
        axis.plot(xs2[:osuma2_idx+1], ys2[:osuma2_idx+1], color="green", linewidth=1, label=lbl)

    axis.set_xlabel("Horizontal distance (m)")
    axis.set_ylabel("Height (m)")
    axis.set_title("Kicker flight path simulation")
    axis.grid(True, alpha=0.3)
    axis.legend(handles=[efh_proxy] + axis.get_legend_handles_labels()[0],
                loc='upper right')
    canvas = FigureCanvas(fig)
    output = BytesIO()
    canvas.print_png(output)
    response = make_response(output.getvalue())
    response.mimetype = 'image/png'
    return response


if __name__ == '__main__':
    app.run()
