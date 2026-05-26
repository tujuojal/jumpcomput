"Plot a PNG using matplotlib in a web request, using Flask."

import os
import secrets
from io import BytesIO

import numpy
import matplotlib
matplotlib.use("agg")
from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas
from matplotlib.figure import Figure

import lentoODE
import inrunODE
import land
import inter

from flask import Flask, make_response, render_template, url_for, request, session
from wtforms import Form, FloatField
from wtforms.validators import NumberRange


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
    desitime   = FloatField('Desired hang time (s)',       default=2,
                            validators=[NumberRange(min=0.0,  max=20.0,  message='desitime must be 0–20 s')])
    landlength = FloatField('Landing table length (m)',    default=10,
                            validators=[NumberRange(min=0.0,  max=100.0, message='landlength must be 0–100 m')])
    landangle  = FloatField('Landing angle (°)',           default=24,
                            validators=[NumberRange(min=0.1,  max=89.0,  message='landangle must be 0.1–89°')])
    landheight = FloatField('Landing height (m)',          default=20,
                            validators=[NumberRange(min=0.0,  max=200.0, message='landheight must be 0–200 m')])
    landdrop   = FloatField('Drop from takeoff (m)',       default=1,
                            validators=[NumberRange(min=0.0,  max=50.0,  message='landdrop must be 0–50 m')])


app = Flask(__name__)
app.secret_key = os.environ.get('SECRET_KEY', 'jumpcomput-change-this-secret-in-production')

_UNCERTAINTY_SCALES = [0.9, 1.1]
_COMPRESSION_M = 0.3  # assumed body compression distance for peak g estimate


def _impact_g(v_perp):
    """Convert normal impact speed (m/s) to peak deceleration in g's."""
    if v_perp is None:
        return None
    return v_perp**2 / (2 * _COMPRESSION_M * 9.81)


def _clamp(value, lo, hi, default):
    try:
        return max(lo, min(hi, float(value)))
    except (TypeError, ValueError):
        return default


def _build_figure(friction, airdrag, radius, radius2, angle_deg, takeangle_deg, flat,
                  height, takeheight, landlength, landangle_deg, landheight, landdrop):
    """Run the kicker simulation and return a matplotlib Figure."""
    angle_rad    = angle_deg    * numpy.pi / 180.
    takeangle_rad = takeangle_deg * numpy.pi / 180.

    def make_inrun(scale=1.0):
        ir = inrunODE.Inrun()
        ir.C = friction * scale
        ir.D = airdrag * scale
        ir.ylengthstr  = height
        ir.runangle    = angle_rad
        ir.radius      = radius
        ir.radius2     = radius2
        ir.flat        = flat
        ir.takeoffAngle  = takeangle_rad
        ir.takeoffHeight = takeheight
        ir.ratkaise()
        kode = ir.takeoff2()
        return ir, kode

    def make_flight(ir, kode, scale=1.0):
        lent = lentoODE.Lento(ir.sx[kode], ir.sy[kode], ir.vx[kode], ir.vy[kode])
        lent.D = airdrag * scale
        lent.ratkaise()
        return lent

    def make_landing(ir, kode):
        return land.Land(takeheight=landdrop, length=landlength, landangle=landangle_deg,
                         landheight=landheight, takesx=ir.sx[kode], takesy=ir.sy[kode])

    fig = Figure(figsize=(10, 6))
    axis = fig.add_subplot(1, 1, 1)

    ir, kode = make_inrun()
    lent = make_flight(ir, kode)
    alast = make_landing(ir, kode)
    osuma_idx = inter.osuma(lent, alast)
    g_nom = _impact_g(inter.impact_speed(osuma_idx, lent, alast))

    axis.plot(lent.sx[:osuma_idx + 1], lent.sy[:osuma_idx + 1],
              color="red", linewidth=2, label="Flight path")
    axis.plot(ir.sx[:kode + 1], ir.sy[:kode + 1],
              color="black", linewidth=2, label="Kicker")
    axis.plot(alast.xx, alast.yy,
              color="steelblue", linewidth=1.5, label="Landing zone")

    g_band = []
    for band_idx, scale in enumerate(_UNCERTAINTY_SCALES):
        ir2, kode2 = make_inrun(scale)
        lent2 = make_flight(ir2, kode2, scale)
        alast2 = make_landing(ir2, kode2)
        osuma2_idx = inter.osuma(lent2, alast2)
        g_band.append(_impact_g(inter.impact_speed(osuma2_idx, lent2, alast2)))
        lbl = "±10% uncertainty" if band_idx == 0 else "_nolegend_"
        axis.plot(lent2.sx[:osuma2_idx + 1], lent2.sy[:osuma2_idx + 1],
                  color="green", linewidth=1, label=lbl)

    axis.set_xlabel("Horizontal distance (m)")
    axis.set_ylabel("Height (m)")
    axis.set_title("Kicker flight path simulation")
    axis.grid(True, alpha=0.3)
    axis.legend(loc='upper right')

    if g_nom is not None:
        g_band_valid = [g for g in g_band if g is not None]
        if g_band_valid:
            g_lo, g_hi = min(g_band_valid), max(g_band_valid)
            impact_text = f"Landing impact: {g_nom:.1f} g  (band: {g_lo:.1f}–{g_hi:.1f} g)"
        else:
            impact_text = f"Landing impact: {g_nom:.1f} g"
        axis.text(0.98, 0.04, impact_text,
                  transform=axis.transAxes, ha='right', va='bottom',
                  fontsize=9, bbox=dict(boxstyle='round', facecolor='lightyellow', alpha=0.85))

    return fig


def _fig_to_png(fig):
    canvas = FigureCanvas(fig)
    output = BytesIO()
    canvas.print_png(output)
    response = make_response(output.getvalue())
    response.mimetype = 'image/png'
    return response


@app.route("/", methods=['GET', 'POST'])
def simple():
    form = Data(request.form)
    if request.method == 'POST':
        submitted = request.form.get('_csrf_token', '')
        expected  = session.get('_csrf_token', '')
        if not submitted or not secrets.compare_digest(submitted, expected):
            return 'CSRF validation failed', 403
        if not form.validate():
            return render_template('template_form.html', form=form,
                                   csrf_token=session.get('_csrf_token', ''))
        session['_csrf_token'] = secrets.token_hex(32)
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
        return render_template('completed_template.html', form=form,
                               csrf_token=session['_csrf_token'])
    else:
        session['_csrf_token'] = secrets.token_hex(32)
        return render_template('template_form.html', form=form,
                               csrf_token=session['_csrf_token'])


@app.route('/plot.png')
def plot():
    fig = _build_figure(
        friction=0.05, airdrag=0.4, radius=25, radius2=20,
        angle_deg=24, takeangle_deg=20, flat=5, height=24, takeheight=4,
        landlength=10, landangle_deg=24, landheight=20, landdrop=1,
    )
    return _fig_to_png(fig)


@app.route('/replot.png')
def replot():
    fd = session.get('form_data', {})
    fig = _build_figure(
        friction    = _clamp(fd.get('friction'),   0.0,  0.5,   0.05),
        airdrag     = _clamp(fd.get('airdrag'),    0.0,  5.0,   0.4),
        radius      = _clamp(fd.get('radius'),     1.0,  200.0, 25.),
        radius2     = _clamp(fd.get('radius2'),    1.0,  200.0, 20.),
        angle_deg   = _clamp(fd.get('angle'),      0.0,  89.0,  24.),
        takeangle_deg = _clamp(fd.get('takeangle'),  0.0,  89.0,  20.),
        flat        = _clamp(fd.get('flat'),       0.0,  100.0, 5.),
        height      = _clamp(fd.get('height'),     0.0,  200.0, 24.),
        takeheight  = _clamp(fd.get('takeheight'), 0.0,  50.0,  4.),
        landlength  = _clamp(fd.get('landlength'), 0.0,  100.0, 10.),
        landangle_deg = _clamp(fd.get('landangle'),  0.1,  89.0,  24.),
        landheight  = _clamp(fd.get('landheight'), 0.0,  200.0, 20.),
        landdrop    = _clamp(fd.get('landdrop'),   0.0,  50.0,  1.),
    )
    return _fig_to_png(fig)


if __name__ == '__main__':
    app.run()
