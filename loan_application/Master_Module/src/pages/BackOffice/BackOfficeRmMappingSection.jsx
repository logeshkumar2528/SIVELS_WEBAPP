import { useCallback, useEffect, useState } from 'react';
import { LoaderCircle, Plus, Trash2, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  createBackOfficeRmMapping,
  deleteBackOfficeRmMapping,
  getBackOfficeRmMappings,
  updateBackOfficeRmMapping,
} from '../../api/backOfficeApi';
import { getAllRelationshipManagers } from '../../api/rmApi';
import { getCurrentUserId } from '../../utils/authHelper';
import './BackOfficeRmMappingSection.css';

const normaliseList = (response) => {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.data)) return response.data;
  if (Array.isArray(response?.value)) return response.value;
  if (Array.isArray(response?.data?.value)) return response.data.value;
  return [];
};

const getApiMessage = (err, fallback) =>
  err?.response?.data?.message ||
  err?.response?.data?.Message ||
  (typeof err?.response?.data === 'string' ? err.response.data : '') ||
  err?.message ||
  fallback;

export default function BackOfficeRmMappingSection({ backOfficeId }) {
  const [mappings, setMappings] = useState([]);
  const [rms, setRms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [selectedRmId, setSelectedRmId] = useState('');
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    if (!backOfficeId) return;
    setLoading(true);
    setError('');
    try {
      const [mappingRes, rmRes] = await Promise.all([
        getBackOfficeRmMappings(backOfficeId),
        getAllRelationshipManagers(),
      ]);
      setMappings(normaliseList(mappingRes));
      setRms(normaliseList(rmRes));
    } catch (err) {
      const msg = getApiMessage(err, 'Unable to load RM access mappings.');
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [backOfficeId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAdd = async (event) => {
    event.preventDefault();
    if (!selectedRmId) {
      toast.error('Select a Relationship Manager first.');
      return;
    }
    setAdding(true);
    setError('');
    try {
      await createBackOfficeRmMapping({
        backOfficeId: Number(backOfficeId),
        rmId: Number(selectedRmId),
        districtId: null,
        createdBy: getCurrentUserId(),
      });
      toast.success('RM access mapping added.');
      setSelectedRmId('');
      await loadData();
    } catch (err) {
      const msg = getApiMessage(err, 'Unable to add RM mapping.');
      setError(msg);
      toast.error(msg);
    } finally {
      setAdding(false);
    }
  };

  const handleToggleActive = async (row) => {
    const id = row.backOfficeRMMappingId ?? row.BackOfficeRMMappingId;
    const isActive = Boolean(row.isActive ?? row.IsActive);
    const districtId = row.districtId ?? row.DistrictId ?? null;
    setBusyId(id);
    setError('');
    try {
      await updateBackOfficeRmMapping(id, {
        districtId: districtId != null ? Number(districtId) : null,
        isActive: !isActive,
        modifiedBy: getCurrentUserId(),
      });
      toast.success(!isActive ? 'Mapping activated.' : 'Mapping deactivated.');
      await loadData();
    } catch (err) {
      const msg = getApiMessage(err, 'Unable to update RM mapping.');
      setError(msg);
      toast.error(msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (row) => {
    const id = row.backOfficeRMMappingId ?? row.BackOfficeRMMappingId;
    setBusyId(id);
    setError('');
    try {
      await deleteBackOfficeRmMapping(id);
      toast.success('RM mapping removed.');
      await loadData();
    } catch (err) {
      const msg = getApiMessage(err, 'Unable to delete RM mapping.');
      setError(msg);
      toast.error(msg);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="rm-section bo-rm-mapping-section">
      <div className="rm-section-title">
        <Users size={18} />
        <div>
          <h2>RM Access Mapping</h2>
        </div>
      </div>

      <form className="bo-rm-mapping-add" onSubmit={handleAdd}>
        <label className="form-group">
          <span className="form-label">
            Relationship Manager <b className="text-danger">*</b>
          </span>
          <select
            className="form-input"
            value={selectedRmId}
            onChange={(e) => setSelectedRmId(e.target.value)}
            disabled={loading || adding}
          >
            <option value="">Select RM</option>
            {rms.map((rm) => {
              const id = rm.rmId ?? rm.RMId ?? rm.id;
              const code = rm.rmCode ?? rm.RMCode ?? '';
              const name = rm.fullName ?? rm.FullName ?? rm.name ?? '';
              return (
                <option key={id} value={id}>
                  {code ? `${code} — ${name}` : name}
                </option>
              );
            })}
          </select>
        </label>

        <div className="bo-rm-mapping-add-action">
          <button
            type="submit"
            className="masters-btn-primary"
            disabled={loading || adding || !selectedRmId}
          >
            {adding ? (
              <>
                <LoaderCircle className="rm-spinner" size={16} /> Adding…
              </>
            ) : (
              <>
                <Plus size={16} /> Add Mapping
              </>
            )}
          </button>
        </div>
      </form>

      {error && <p className="form-error-msg">{error}</p>}

      {loading ? (
        <div className="bo-rm-mapping-empty">Loading RM mappings…</div>
      ) : mappings.length === 0 ? (
        <div className="bo-rm-mapping-empty">
          No RMs mapped to this Back Office officer yet.
        </div>
      ) : (
        <div className="bo-rm-mapping-table-wrap">
          <table className="bo-rm-mapping-table">
            <thead>
              <tr>
                <th>RM Code</th>
                <th>RM Name</th>
                <th>District</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {mappings.map((row) => {
                const id = row.backOfficeRMMappingId ?? row.BackOfficeRMMappingId;
                const rmCode = row.rmCode ?? row.RMCode ?? '—';
                const rmName = row.rmFullName ?? row.RMFullName ?? '—';
                const districtName = row.districtName ?? row.DistrictName ?? 'All Districts';
                const active = Boolean(row.isActive ?? row.IsActive);
                const isBusy = busyId === id;

                return (
                  <tr key={id}>
                    <td>{rmCode}</td>
                    <td>{rmName}</td>
                    <td>{districtName}</td>
                    <td>
                      <span className={`bo-rm-status ${active ? 'bo-rm-status--active' : 'bo-rm-status--inactive'}`}>
                        {active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <div className="bo-rm-row-actions">
                        <button
                          type="button"
                          className="masters-btn-secondary bo-rm-btn-sm"
                          onClick={() => handleToggleActive(row)}
                          disabled={isBusy}
                        >
                          {active ? 'Deactivate' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          className="bo-rm-btn-danger bo-rm-btn-sm"
                          onClick={() => handleDelete(row)}
                          disabled={isBusy}
                          title="Remove mapping"
                        >
                          <Trash2 size={14} /> Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
