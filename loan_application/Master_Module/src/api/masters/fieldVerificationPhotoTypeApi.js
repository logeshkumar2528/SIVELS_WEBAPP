import axiosInstance from '../axiosInstance';

const BASE_ENDPOINT = '/FieldVerificationPhotoTypeMaster';

export const getFieldVerificationPhotoTypes = async (params = {}) => {
  const response = await axiosInstance.get(BASE_ENDPOINT, { params });
  return response.data;
};

export const getFieldVerificationPhotoTypeById = async (id) => {
  const response = await axiosInstance.get(`${BASE_ENDPOINT}/${id}`);
  return response.data;
};

export const createFieldVerificationPhotoType = async (data) => {
  const response = await axiosInstance.post(BASE_ENDPOINT, data);
  return response.data;
};

export const updateFieldVerificationPhotoType = async (id, data) => {
  const response = await axiosInstance.put(`${BASE_ENDPOINT}/${id}`, data);
  return response.data;
};

export const deleteFieldVerificationPhotoType = async (id) => {
  const response = await axiosInstance.delete(`${BASE_ENDPOINT}/${id}`);
  return response.data;
};
